### routers/finance.py
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.orm import Session
from sqlalchemy import func
from datetime import date, timedelta
from typing import Optional
import database, models, schemas, utils
from services import dashboard, transaction, goal as goal_service, bank_import

router = APIRouter(prefix="/api", tags=["Finance"])

# --- IMPORT CSV ---
@router.post("/import/preview")
async def preview_import(file: UploadFile = File(...), db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    return await bank_import.parse_bank_csv(db, file, owner_id)

@router.post("/import/confirm")
def confirm_import(data: schemas.ImportConfirm, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    # Weryfikacja własności konta — nie pozwól importować na cudze konto
    account = db.query(models.Account).filter(
        models.Account.id == data.account_id,
        models.Account.user_id == owner_id
    ).first()
    if not account:
        raise HTTPException(status_code=404, detail="Konto nie istnieje")
    return bank_import.save_imported_transactions(db, data.account_id, data.transactions)

# --- DASHBOARD & STATS ---
@router.get("/dashboard")
def get_dashboard(offset: int = 0, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    data = dashboard.get_dashboard_data(db, offset, owner_id)
    for tx in data["recent_transactions"]:
        if tx["category_name"] and tx["category_name"] != "-" and tx["category_name"] != "Transfer":
            cat = db.query(models.Category).filter(
                models.Category.name == tx["category_name"],
                models.Category.user_id == owner_id
            ).first()
            if cat:
                tx["category_icon"] = cat.icon_name
                tx["category_color"] = cat.color
    return data

@router.get("/stats/trend")
def get_trend(db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    return dashboard.get_trend_data(db, owner_id)

# --- TRANSAKCJE ---
@router.post("/transactions")
def add_transaction(tx: schemas.TransactionCreate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    transaction.create_transaction(db, tx, owner_id)
    return {"status": "added"}

@router.put("/transactions/{tx_id}")
def update_transaction(tx_id: int, tx_data: schemas.TransactionCreate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    transaction.update_transaction(db, tx_id, tx_data, owner_id)
    return {"status": "updated"}

@router.delete("/transactions/{tx_id}")
def delete_transaction(tx_id: int, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    transaction.delete_transaction(db, tx_id, owner_id)
    return {"status": "deleted"}

@router.get("/transactions/search")
def search_transactions(
    q: Optional[str] = None, date_from: Optional[date] = None, date_to: Optional[date] = None,
    category_id: Optional[int] = None, account_id: Optional[int] = None, type: Optional[str] = None,
    min_amount: Optional[float] = None, max_amount: Optional[float] = None,
    uncategorized: bool = False,
    db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)
):
    owner_id = database.get_data_owner_id(current_user, db)
    result = transaction.search_transactions(db, q, date_from, date_to, category_id, account_id, type, min_amount, max_amount, owner_id, uncategorized=uncategorized)
    for tx in result["transactions"]:
        if tx["category"] and tx["category"] != "-" and tx["category"] != "Transfer":
            cat = db.query(models.Category).filter(
                models.Category.name == tx["category"],
                models.Category.user_id == owner_id
            ).first()
            if cat:
                tx["category_icon"] = cat.icon_name
                tx["category_color"] = cat.color
    return result

@router.put("/transactions/{tx_id}/category")
def assign_transaction_category(
    tx_id: int, payload: schemas.CategoryAssign,
    db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)
):
    """Szybkie przypisanie kategorii transakcji bez kategorii (widok 'Bez kategorii')."""
    owner_id = database.get_data_owner_id(current_user, db)
    return transaction.assign_category(db, tx_id, payload.category_id, payload.apply_to_similar, owner_id)

# --- CELE ---
@router.get("/goals")
def get_goals(db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    goals = db.query(models.Goal).filter(
        models.Goal.is_archived == False,
        models.Goal.user_id == owner_id
    ).all()
    start_date, end_date = utils.get_billing_period(db, 0, user_id=owner_id)
    result = []
    for g in goals:
        goal_data = {
            "id": g.id, "name": g.name,
            "target_amount": float(g.target_amount),
            "current_amount": float(g.current_amount),
            "deadline": str(g.deadline),
            "account_id": g.account_id,
            "monthly_need": 0.0
        }
        remaining = float(g.target_amount) - float(g.current_amount)
        if remaining > 0:
            cycles_left = 1; check_offset = 0
            while True:
                _, cycle_end = utils.get_billing_period(db, check_offset, user_id=owner_id)
                if cycle_end >= g.deadline: break
                cycles_left += 1; check_offset += 1
                if cycles_left > 120: break
            contribs = db.query(func.sum(models.GoalContribution.amount)).filter(
                models.GoalContribution.goal_id == g.id,
                models.GoalContribution.date >= start_date,
                models.GoalContribution.date <= end_date
            ).scalar()
            paid_this_cycle = float(contribs) if contribs else 0.0
            virtual_start_amount = float(g.current_amount) - paid_this_cycle
            total_missing_at_start = float(g.target_amount) - virtual_start_amount
            rate_per_cycle = total_missing_at_start / cycles_left
            actual_need = rate_per_cycle - paid_this_cycle
            if actual_need < 0: actual_need = 0.0
            goal_data["monthly_need"] = actual_need
        result.append(goal_data)
    return result

@router.post("/goals")
def create_goal(goal: schemas.GoalCreate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    acc = db.query(models.Account).filter(
        models.Account.id == goal.account_id,
        models.Account.user_id == owner_id
    ).first()
    if not acc or not acc.is_savings:
        raise HTTPException(status_code=400, detail="Cel musi być przypisany do konta oszczędnościowego")
    db.add(models.Goal(**goal.dict(), user_id=owner_id))
    db.commit()
    return {"status": "ok"}

@router.post("/goals/{goal_id}/fund")
def fund_goal(goal_id: int, fund: schemas.GoalFund, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    goal_service.fund_goal(db, goal_id, fund, owner_id)
    return {"status": "funded"}

@router.post("/goals/{goal_id}/withdraw")
def withdraw_goal_funds(goal_id: int, withdraw: schemas.GoalWithdraw, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    goal_service.withdraw_goal(db, goal_id, withdraw, owner_id)
    return {"status": "withdrawn"}

@router.put("/goals/{goal_id}")
def update_goal(goal_id: int, goal_data: schemas.GoalUpdate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    db_goal = db.query(models.Goal).filter(
        models.Goal.id == goal_id,
        models.Goal.user_id == owner_id
    ).first()
    if not db_goal:
        raise HTTPException(status_code=404, detail="Cel nie istnieje")
    acc = db.query(models.Account).filter(
        models.Account.id == goal_data.account_id,
        models.Account.user_id == owner_id
    ).first()
    if not acc or not acc.is_savings:
        raise HTTPException(status_code=400, detail="Cel musi być przypisany do konta oszczędnościowego")
    db_goal.name = goal_data.name
    db_goal.target_amount = goal_data.target_amount
    db_goal.deadline = goal_data.deadline
    db_goal.account_id = goal_data.account_id
    db.commit()
    return {"status": "updated"}

@router.post("/goals/{goal_id}/transfer")
def transfer_goal_funds(goal_id: int, transfer: schemas.GoalTransfer, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    goal_service.transfer_goal(db, goal_id, transfer, owner_id)
    return {"status": "transferred"}

@router.delete("/goals/{goal_id}")
def delete_goal(goal_id: int, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    try:
        goal = db.query(models.Goal).filter(
            models.Goal.id == goal_id,
            models.Goal.user_id == owner_id
        ).first()
        if not goal:
            raise HTTPException(status_code=404, detail="Cel nie istnieje")
        db.query(models.GoalContribution).filter(
            models.GoalContribution.goal_id == goal_id
        ).delete()
        db.delete(goal)
        db.commit()
        return {"status": "deleted"}
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Błąd serwera: {str(e)}")

@router.post("/goals/{goal_id}/archive")
def archive_goal(goal_id: int, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    try:
        goal = db.query(models.Goal).filter(
            models.Goal.id == goal_id,
            models.Goal.user_id == owner_id
        ).first()
        if not goal:
            raise HTTPException(status_code=404, detail="Cel nie istnieje")
        goal.is_archived = True
        db.commit()
        return {"status": "archived"}
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/goals/archived")
def get_archived_goals(db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    goals = db.query(models.Goal).filter(
        models.Goal.is_archived == True,
        models.Goal.user_id == owner_id
    ).all()
    return [{"id": g.id, "name": g.name, "target_amount": float(g.target_amount),
             "current_amount": float(g.current_amount), "deadline": str(g.deadline),
             "account_id": g.account_id} for g in goals]

# --- LOANS ---
@router.get("/loans")
def get_loans(db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    loans = db.query(models.Loan).filter(
        models.Loan.user_id == owner_id
    ).order_by(models.Loan.next_payment_date).all()
    today = date.today()
    start_date, end_date = utils.get_billing_period(db, 0, user_id=owner_id)
    overdue = []; urgent = []; upcoming = []; all_loans = []
    total_overdue = 0.0; total_urgent = 0.0; total_upcoming = 0.0; total_monthly_payments = 0.0

    for l in loans:
        all_loans.append({"id": l.id, "name": l.name, "total": float(l.total_amount),
            "remaining": float(l.remaining_amount), "monthly": float(l.monthly_payment),
            "next_date": str(l.next_payment_date)})
        if l.remaining_amount <= 0:
            continue
        if start_date <= l.next_payment_date <= end_date:
            total_monthly_payments += float(l.monthly_payment)
        existing_planned = db.query(models.Transaction).filter(
            models.Transaction.loan_id == l.id,
            models.Transaction.status == 'planowana',
            models.Transaction.date >= today
        ).first()
        if existing_planned:
            continue
        days_until = (l.next_payment_date - today).days
        payment_info = {"loan_id": l.id, "name": l.name, "amount": float(l.monthly_payment),
            "date": str(l.next_payment_date), "days_until": days_until}
        if days_until < 0:
            overdue.append(payment_info); total_overdue += float(l.monthly_payment)
        elif days_until <= 7:
            urgent.append(payment_info); total_urgent += float(l.monthly_payment)
        elif days_until <= 30:
            upcoming.append(payment_info); total_upcoming += float(l.monthly_payment)

    return {"loans": all_loans,
        "alerts": {"overdue": overdue, "urgent": urgent, "upcoming": upcoming,
            "total_overdue": total_overdue, "total_urgent": total_urgent,
            "total_upcoming": total_upcoming, "has_alerts": len(overdue) > 0 or len(urgent) > 0},
        "total_monthly_payments": total_monthly_payments,
        "period_start": str(start_date), "period_end": str(end_date)}

@router.post("/loans")
def create_loan(loan: schemas.LoanCreate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    db_loan = models.Loan(**loan.dict(), user_id=owner_id)
    db.add(db_loan); db.commit()
    return {"status": "ok"}

@router.put("/loans/{loan_id}")
def update_loan(loan_id: int, loan: schemas.LoanUpdate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    db_loan = db.query(models.Loan).filter(
        models.Loan.id == loan_id,
        models.Loan.user_id == owner_id
    ).first()
    if not db_loan: raise HTTPException(status_code=404)
    db_loan.name = loan.name; db_loan.total_amount = loan.total_amount
    db_loan.remaining_amount = loan.remaining_amount; db_loan.monthly_payment = loan.monthly_payment
    db_loan.next_payment_date = loan.next_payment_date; db.commit()
    return {"status": "updated"}

# --- KATEGORIE ---
@router.get("/categories")
def get_categories(db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    return db.query(models.Category).filter(
        models.Category.user_id == owner_id
    ).order_by(models.Category.name).all()

@router.post("/categories")
def create_category(cat: schemas.CategoryCreate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    if db.query(models.Category).filter(
        models.Category.name == cat.name,
        models.Category.user_id == owner_id
    ).first():
        raise HTTPException(status_code=400, detail="Kategoria istnieje")
    db.add(models.Category(
        name=cat.name, monthly_limit=cat.monthly_limit,
        icon_name=cat.icon, color=cat.color,
        user_id=owner_id
    ))
    db.commit()
    return {"status": "ok"}

@router.put("/categories/{cat_id}")
def update_category(cat_id: int, cat: schemas.CategoryCreate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    db_cat = db.query(models.Category).filter(
        models.Category.id == cat_id,
        models.Category.user_id == owner_id
    ).first()
    if not db_cat: raise HTTPException(status_code=404)
    db_cat.name = cat.name; db_cat.monthly_limit = cat.monthly_limit
    if cat.icon: db_cat.icon_name = cat.icon
    if cat.color: db_cat.color = cat.color
    db.commit()
    return {"status": "updated"}

@router.delete("/categories/{cat_id}")
def delete_category(cat_id: int, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    db_cat = db.query(models.Category).filter(
        models.Category.id == cat_id,
        models.Category.user_id == owner_id
    ).first()
    if not db_cat:
        raise HTTPException(status_code=404, detail="Kategoria nie istnieje")
    # Odpinamy kategorię od transakcji, płatności cyklicznych i wyuczonych wzorców
    db.query(models.Transaction).filter(
        models.Transaction.category_id == cat_id
    ).update({models.Transaction.category_id: None}, synchronize_session=False)
    db.query(models.RecurringTransaction).filter(
        models.RecurringTransaction.category_id == cat_id
    ).update({models.RecurringTransaction.category_id: None}, synchronize_session=False)
    db.query(models.LearnedPattern).filter(
        models.LearnedPattern.category_id == cat_id
    ).delete(synchronize_session=False)
    db.delete(db_cat)
    db.commit()
    return {"status": "deleted"}

# --- KONTA ---
@router.get("/accounts")
def get_accounts(db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    accounts = db.query(models.Account).filter(
        models.Account.user_id == owner_id
    ).all()
    result = []
    for acc in accounts:
        reserved = 0.0
        if acc.is_savings:
            res_val = db.query(func.sum(models.Goal.current_amount)).filter(
                models.Goal.account_id == acc.id,
                models.Goal.user_id == owner_id,
                models.Goal.is_archived == False
            ).scalar()
            reserved = float(res_val) if res_val else 0.0
        overdraft = float(acc.overdraft_limit or 0)
        bank_booked = float(acc.bank_booked_balance) if acc.bank_booked_balance is not None else None
        bank_expected = round(bank_booked + overdraft, 2) if bank_booked is not None else None
        balance_diff = round(float(acc.balance) - bank_expected, 2) if bank_expected is not None else None
        result.append({"id": acc.id, "name": acc.name, "type": acc.type,
            "balance": float(acc.balance), "is_savings": acc.is_savings,
            "available": float(acc.balance) - reserved,
            "blocked_funds": float(acc.blocked_funds or 0),
            "overdraft_limit": overdraft,
            "bank_booked_balance": bank_booked,
            "bank_expected_balance": bank_expected,
            "bank_balance_updated_at": str(acc.bank_balance_updated_at) if acc.bank_balance_updated_at else None,
            "balance_diff": balance_diff})
    return result

@router.post("/accounts")
def create_account(acc: schemas.AccountUpdate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    db_acc = models.Account(
        name=acc.name, type=acc.type,
        balance=acc.balance, is_savings=acc.is_savings,
        user_id=owner_id
    )
    db.add(db_acc); db.commit()
    return {"status": "ok"}

@router.put("/accounts/{account_id}")
def update_account(account_id: int, acc: schemas.AccountUpdate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    db_acc = db.query(models.Account).filter(
        models.Account.id == account_id,
        models.Account.user_id == owner_id
    ).first()
    if not db_acc: raise HTTPException(status_code=404)
    db_acc.name = acc.name; db_acc.type = acc.type
    db_acc.balance = acc.balance; db_acc.is_savings = acc.is_savings
    db.commit()
    return {"status": "updated"}

@router.delete("/accounts/{account_id}")
def delete_account(account_id: int, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    # 1. Najpierw potwierdzamy własność konta - zanim cokolwiek skasujemy
    db_acc = db.query(models.Account).filter(
        models.Account.id == account_id,
        models.Account.user_id == owner_id
    ).first()
    if not db_acc:
        raise HTTPException(status_code=404, detail="Konto nie istnieje")
    try:
        # 2. Cele przypisane do konta (dot. kont oszczędnościowych) + ich wpłaty
        goal_ids = [g.id for g in db.query(models.Goal.id).filter(
            models.Goal.account_id == account_id,
            models.Goal.user_id == owner_id
        ).all()]
        if goal_ids:
            db.query(models.GoalContribution).filter(
                models.GoalContribution.goal_id.in_(goal_ids)
            ).delete(synchronize_session=False)
            db.query(models.Goal).filter(
                models.Goal.id.in_(goal_ids)
            ).delete(synchronize_session=False)
        # 3. Płatności cykliczne przypisane do tego konta
        db.query(models.RecurringTransaction).filter(
            models.RecurringTransaction.account_id == account_id
        ).delete(synchronize_session=False)
        # 4. Transakcje, których to konto jest źródłem - usuwamy
        db.query(models.Transaction).filter(
            models.Transaction.account_id == account_id
        ).delete(synchronize_session=False)
        # 5. Transakcje, gdzie konto było celem transferu - odpinamy target,
        #    żeby nie skasować strony źródłowej z innego konta
        db.query(models.Transaction).filter(
            models.Transaction.target_account_id == account_id
        ).update({models.Transaction.target_account_id: None}, synchronize_session=False)
        # 6. Samo konto
        db.delete(db_acc)
        db.commit()
        return {"status": "deleted"}
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Błąd serwera: {str(e)}")

# --- USTAWIENIA ---
@router.get("/settings/payday-overrides")
def get_payday_overrides(db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    return db.query(models.PaydayOverride).filter(
        models.PaydayOverride.user_id == owner_id
    ).order_by(
        models.PaydayOverride.year.desc(),
        models.PaydayOverride.month.desc()
    ).all()

@router.post("/settings/payday-overrides")
def add_payday_override(ov: schemas.PaydayOverrideCreate, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    existing = db.query(models.PaydayOverride).filter(
        models.PaydayOverride.year == ov.year,
        models.PaydayOverride.month == ov.month,
        models.PaydayOverride.user_id == owner_id
    ).first()
    if existing: existing.day = ov.day
    else: db.add(models.PaydayOverride(year=ov.year, month=ov.month, day=ov.day, user_id=owner_id))
    db.commit()
    return {"status": "ok"}

@router.delete("/settings/payday-overrides/{id}")
def delete_payday_override(id: int, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    db.query(models.PaydayOverride).filter(
        models.PaydayOverride.id == id,
        models.PaydayOverride.user_id == owner_id
    ).delete()
    db.commit()
    return {"status": "deleted"}

# --- TREND KATEGORII ---
@router.get("/categories/{cat_id}/trend")
def get_category_trend(cat_id: int, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    category = db.query(models.Category).filter(
        models.Category.id == cat_id,
        models.Category.user_id == owner_id
    ).first()
    if not category:
        raise HTTPException(status_code=404, detail="Kategoria nie istnieje")
    data = []
    total_sum = 0.0; months_with_data = 0
    for i in range(5, -1, -1):
        offset = -i
        start, end = utils.get_billing_period(db, offset, user_id=owner_id)
        raw_sum = db.query(func.sum(models.Transaction.amount)).filter(
            models.Transaction.category_id == cat_id,
            models.Transaction.type == 'expense',
            models.Transaction.status == 'zrealizowana',
            models.Transaction.date >= start,
            models.Transaction.date <= end
        ).scalar()
        amount = float(raw_sum) if raw_sum is not None else 0.0
        if amount > 0:
            total_sum += amount; months_with_data += 1
        months = ["Sty", "Lut", "Mar", "Kwi", "Maj", "Cze",
                  "Lip", "Sie", "Wrz", "Paź", "Lis", "Gru"]
        data.append({"label": months[start.month - 1], "amount": amount,
            "period_start": str(start), "period_end": str(end)})
    average = total_sum / months_with_data if months_with_data > 0 else 0.0
    suggested_limit = average * 1.1 if average > 0 else 0.0
    return {"category_name": category.name, "trend": data, "average": average,
        "suggested_limit": suggested_limit, "current_limit": float(category.monthly_limit)}


# --- WYUCZONE REGUŁY KATEGORYZACJI ---
@router.get("/categorization/patterns")
def get_learned_patterns(db: Session = Depends(database.get_db), current_user: models.User = Depends(database.get_current_user)):
    owner_id = database.get_data_owner_id(current_user, db)
    rows = db.query(models.LearnedPattern, models.Category).join(
        models.Category, models.LearnedPattern.category_id == models.Category.id
    ).filter(
        models.LearnedPattern.user_id == owner_id
    ).order_by(
        models.LearnedPattern.hit_count.desc(),
        models.LearnedPattern.updated_at.desc()
    ).all()
    return [
        {
            "id": p.id,
            "merchant_token": p.merchant_token,
            "category_id": p.category_id,
            "category_name": c.name,
            "category_color": c.color or "#94a3b8",
            "hit_count": p.hit_count,
            "updated_at": str(p.updated_at) if p.updated_at else None,
        }
        for p, c in rows
    ]


@router.delete("/categorization/patterns/{pattern_id}")
def delete_learned_pattern(pattern_id: int, db: Session = Depends(database.get_db), current_user: models.User = Depends(database.require_admin)):
    owner_id = database.get_data_owner_id(current_user, db)
    pattern = db.query(models.LearnedPattern).filter(
        models.LearnedPattern.id == pattern_id,
        models.LearnedPattern.user_id == owner_id
    ).first()
    if not pattern:
        raise HTTPException(status_code=404, detail="Reguła nie istnieje")
    db.delete(pattern)
    db.commit()
    return {"status": "deleted"}
