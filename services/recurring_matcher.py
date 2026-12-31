"""Automatyczne parowanie zaimportowanych transakcji z regułami płatności cyklicznych."""
from datetime import date, datetime
import re
from sqlalchemy.orm import Session
import models, utils


def _to_date(val):
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    if isinstance(val, str):
        try:
            return date.fromisoformat(val[:10])
        except ValueError:
            return None
    return None


def _extract_tokens(text: str) -> list:
    if not text:
        return []
    return [t for t in re.findall(r"[a-zA-Z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]+", text.lower()) if len(t) >= 3]


def _rule_matches_tx(rule: models.RecurringTransaction, tx: models.Transaction) -> bool:
    if tx.type != "expense":
        return False
    if rule.account_id and tx.account_id != rule.account_id:
        return False

    rule_amt = float(rule.amount or 0)
    tx_amt = float(tx.amount or 0)
    if rule_amt <= 0 or tx_amt <= 0:
        return False

    diff = abs(tx_amt - rule_amt)
    tolerance = max(1.0, 0.05 * rule_amt)
    if diff > tolerance:
        return False

    desc_lower = (tx.description or "").lower()
    tokens = _extract_tokens(rule.name or "")
    if tokens:
        matched_tokens = sum(1 for tok in tokens if tok in desc_lower)
        required = len(tokens) if len(tokens) <= 2 else 2
        if matched_tokens >= required:
            return True

    # Fallback: ta sama kategoria i identyczna kwota (co do 5 groszy)
    if rule.category_id and tx.category_id == rule.category_id and diff <= 0.05:
        return True

    return False


def _period_for_date(db: Session, user_id: int, tx_date):
    d = _to_date(tx_date)
    if d is not None:
        for offset in (0, -1, 1):
            start, end = utils.get_billing_period(db, offset, user_id=user_id)
            if start <= d <= end:
                return start, end
    return utils.get_billing_period(db, 0, user_id=user_id)


def match_recurring_after_import(db: Session, user_id: int, imported_txs: list) -> list:
    """Paruje nowo zaimportowane wydatki z aktywnymi regułami RecurringTransaction.

    - Ustawia `rule.last_run_date = tx.date`, żeby nie pojawiało się zbędne
      przypomnienie o opłaconym już rachunku.
    - Jeśli w tym samym cyklu istniała już 'planowana' transakcja dla tej reguły,
      usuwa ją (prawdziwa transakcja z banku już ją zastąpiła → brak podwójnego
      liczenia w prognozie).

    Nie robi commitu — wywoływać wewnątrz transakcji importu.
    """
    if not imported_txs:
        return []

    rules = db.query(models.RecurringTransaction).filter(
        models.RecurringTransaction.user_id == user_id,
        models.RecurringTransaction.is_active == True,
    ).all()
    if not rules:
        return []

    matches = []
    for tx in imported_txs:
        if tx.type != "expense":
            continue
        tx_date = _to_date(tx.date)
        if tx_date is None:
            continue
        period_start, period_end = _period_for_date(db, user_id, tx_date)

        for rule in rules:
            last_run = _to_date(rule.last_run_date)
            if last_run and period_start <= last_run <= period_end:
                continue
            if not _rule_matches_tx(rule, tx):
                continue

            rule.last_run_date = tx_date

            # Usuń ewentualny planowany odpowiednik z tego cyklu (nie rusza salda,
            # bo planowane nie zmieniają account.balance).
            planned_candidates = db.query(models.Transaction).filter(
                models.Transaction.account_id == tx.account_id,
                models.Transaction.status == "planowana",
                models.Transaction.type == "expense",
                models.Transaction.date >= period_start,
                models.Transaction.date <= period_end,
            ).all()

            removed_planned = False
            rule_amt = float(rule.amount or 0)
            tolerance = max(1.0, 0.05 * rule_amt)
            for p_tx in planned_candidates:
                same_name = (p_tx.description or "").strip().lower() == (rule.name or "").strip().lower()
                same_cat_amt = (
                    rule.category_id
                    and p_tx.category_id == rule.category_id
                    and abs(float(p_tx.amount or 0) - rule_amt) <= tolerance
                )
                if same_name or same_cat_amt:
                    db.delete(p_tx)
                    removed_planned = True
                    break

            matches.append((rule.id, rule.name, tx.id, removed_planned))
            print(
                f"[RECURRING-MATCH] Reguła '{rule.name}' (id={rule.id}) dopasowana do "
                f"tx id={tx.id} ({tx.date}, {tx.amount} zł), usunięto_planowaną={removed_planned}"
            )
            break

    return matches
