# routers/banking.py
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from datetime import date, datetime, timezone, timedelta
import database, models
from services import banking as banking_service
from services.banking import parse_ing_transactions

router = APIRouter(prefix="/api/banking", tags=["Banking"])

# Throttling krótkoterminowy /sync (debounce 60s) trzymany W PAMIĘCI procesu,
# NIE w BankSession.last_sync — ten licznik ma znaczyć WYŁĄCZNIE datę ostatniego
# UDANEGO IMPORTU (używa go też auto_import.sh do wykrywania luki przy nadrabianiu
# zaległości). Bezpieczne: usługa działa jako pojedynczy proces uvicorn (bez
# --workers), więc stan w pamięci jest spójny między żądaniami.
_last_sync_attempt_at: dict = {}


def _is_closed_session_error(exc: HTTPException) -> bool:
    """Rozpoznaje błąd zamkniętej/wygasłej sesji Enable Banking (ING) po treści.

    ING zwraca wtedy 401 z {"error":"CLOSED_SESSION","message":"Session is
    closed"}, co services/banking.py opakowuje w HTTPException(500, detail=...)
    zawierający surowy tekst odpowiedzi banku — stąd sprawdzanie po substringu,
    nie po kodzie HTTP (kod jest naszym, nie bankowym).
    """
    detail = str(exc.detail or "")
    return "CLOSED_SESSION" in detail or "Session is closed" in detail


def _mark_session_expired(db: Session, session: "models.BankSession"):
    """Oznacza sesję bankową jako wygasłą, żeby UI pokazał przycisk ponownego
    połączenia zamiast cicho ponawiać próby skazane na ten sam błąd."""
    if session.status != "expired":
        session.status = "expired"
        db.commit()
        print(f"[BANKING] Sesja bankowa user_id={session.user_id} oznaczona jako "
              f"wygasła (CLOSED_SESSION) — wymagane ponowne połączenie.")


def _check_and_mark_expiry(db: Session, session: "models.BankSession") -> bool:
    """Sprawdza czy sesja jest wygasła — jawnie (status=='expired', np. po
    CLOSED_SESSION z banku) ALBO po dacie (minął valid_until, zgoda PSD2
    wygasła niezależnie od tego czy ktokolwiek próbował jej użyć).

    Gdy wygaśnięcie wykryte TYLKO po dacie (status w bazie wciąż 'active'),
    od razu zapisuje 'expired' — żeby kolejne wywołania (filtr w /sync,
    /import) nie marnowały zapytania do banku, które i tak zakończyłoby się
    tym samym błędem.

    Zwraca True jeśli sesja jest wygasła.
    """
    if session.status == "expired":
        return True
    if session.valid_until:
        vu = session.valid_until
        if vu.tzinfo is None:
            vu = vu.replace(tzinfo=timezone.utc)
        if datetime.now(timezone.utc) >= vu:
            session.status = "expired"
            db.commit()
            print(f"[BANKING] Sesja bankowa user_id={session.user_id} wygasła wg "
                  f"valid_until ({session.valid_until}) — oznaczona jako expired "
                  f"bez kontaktu z bankiem.")
            return True
    return False


@router.get("/banks")
def get_banks(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(database.get_current_user)
):
    """Lista dostępnych banków"""
    banks = banking_service.get_available_banks("PL")
    return {"banks": [{"name": b["name"], "logo": b["logo"]} for b in banks]}


@router.post("/connect")
def connect_bank(
    bank_name: str,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(database.get_current_user)
):
    """Rozpoczyna połączenie z bankiem — zwraca URL autoryzacji"""
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Tylko admin może łączyć konto bankowe")
    auth_url = banking_service.start_bank_auth(bank_name)
    return {"auth_url": auth_url}


def _get_24h_quota(db: Session, user_id: int) -> tuple:
    """Zwraca (used_24h, remaining_24h, next_slot_available_at_iso) dla kroczącego okna 24h."""
    cutoff = datetime.utcnow() - timedelta(hours=24)
    recent = db.query(models.BankSyncLog).filter(
        models.BankSyncLog.user_id == user_id,
        models.BankSyncLog.created_at >= cutoff,
    ).order_by(models.BankSyncLog.created_at.asc()).all()
    used = len(recent)
    remaining = max(0, 4 - used)
    next_slot_iso = None
    if used >= 4:
        next_dt = recent[0].created_at + timedelta(hours=24)
        next_slot_iso = next_dt.replace(tzinfo=timezone.utc).isoformat()
    return used, remaining, next_slot_iso


def _record_sync_log(db: Session, user_id: int, action: str) -> None:
    """Rejestruje wywołanie banku w bank_sync_logs i czyści wpisy starsze niż 7 dni."""
    now_utc_naive = datetime.utcnow()
    db.add(models.BankSyncLog(user_id=user_id, action=action, created_at=now_utc_naive))
    db.query(models.BankSyncLog).filter(
        models.BankSyncLog.user_id == user_id,
        models.BankSyncLog.created_at < now_utc_naive - timedelta(days=7),
    ).delete(synchronize_session=False)


def _parse_session_valid_until(session_data: dict) -> datetime:
    """Odczytuje realną datę wygaśnięcia sesji z odpowiedzi Enable Banking (UTC).
    Jeśli bank nie zwróci pola access.valid_until, bezpieczny fallback to 90 dni."""
    raw = (session_data.get("access") or {}).get("valid_until") or session_data.get("valid_until")
    if isinstance(raw, str) and raw:
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            if dt.tzinfo is not None:
                dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
            return dt
        except ValueError:
            pass
    return (datetime.now(timezone.utc) + timedelta(days=90)).replace(tzinfo=None)


@router.get("/callback")
def banking_callback(
    code: str,
    request: Request,
    db: Session = Depends(database.get_db)
):
    """Callback po autoryzacji w banku."""
    try:
        session_data = banking_service.create_session(code)
        session_id = session_data.get("session_id") or session_data.get("id")
        valid_until = _parse_session_valid_until(session_data)

        user = db.query(models.User).filter(
            models.User.role == "admin"
        ).first()

        if not user:
            return RedirectResponse("/?banking=error")

        existing = db.query(models.BankSession).filter(
            models.BankSession.user_id == user.id
        ).first()

        if existing:
            existing.session_id = session_id
            existing.status = "active"
            existing.valid_until = valid_until
            # UWAGA: celowo NIE zerujemy last_sync. To pole ma znaczyć "data
            # ostatniego udanego importu" i jest używane przez auto_import.sh
            # do auto-nadrabiania luki po ponownym połączeniu (np. po wygaśnięciu
            # sesji) — wyzerowanie go tutaj skasowałoby informację o tym, od
            # kiedy trzeba nadrobić zaległe transakcje.
        else:
            bank_session = models.BankSession(
                user_id=user.id,
                session_id=session_id,
                bank_name="ING Bank Śląski",
                bank_country="PL",
                status="active",
                valid_until=valid_until
            )
            db.add(bank_session)

        db.commit()
        return RedirectResponse("/?banking=success")

    except Exception as e:
        print(f"❌ Banking callback error: {e}")
        return RedirectResponse("/?banking=error")


@router.get("/status")
def get_banking_status(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(database.get_current_user)
):
    """Sprawdza status połączenia z bankiem"""
    owner_id = database.get_data_owner_id(current_user, db)
    session = db.query(models.BankSession).filter(
        models.BankSession.user_id == owner_id
    ).first()

    if not session:
        return {
            "connected": False,
            "session_expired": False,
            "bank_name": None,
            "status": None,
            "valid_until": None,
            "last_sync": None,
            "syncs_used_today": 0,
            "syncs_remaining_today": 4,
            "next_slot_available_at": None,
            "days_until_expiry": None,
            "expiring_soon": False
        }

    # Realne kroczące okno 24-godzinne (zgodne z limitem PSD2 ING)
    syncs_used, syncs_remaining, next_slot_iso = _get_24h_quota(db, owner_id)

    # Wygaśnięcie wykrywane PROAKTYWNIE po dacie (valid_until), nie tylko po
    # fakcie (CLOSED_SESSION z banku) — patrz _check_and_mark_expiry. Dzięki
    # temu przycisk "Połącz z ING" pojawia się od razu po minięciu valid_until,
    # zero zapytań do banku potrzebnych do tego wykrycia.
    expired = _check_and_mark_expiry(db, session)

    days_until_expiry = None
    expiring_soon = False
    if session.valid_until and not expired:
        vu = session.valid_until
        if vu.tzinfo is None:
            vu = vu.replace(tzinfo=timezone.utc)
        delta = vu - datetime.now(timezone.utc)
        days_until_expiry = max(0, delta.days)
        expiring_soon = days_until_expiry <= 7

    # "connected" odzwierciedla REALNY stan sesji (status=="active"), nie tylko
    # istnienie wiersza w bazie — inaczej wygasła sesja (CLOSED_SESSION) wyglądałaby
    # na połączoną i UI nie pokazałby przycisku ponownego połączenia.
    return {
        "connected": not expired,
        "session_expired": expired,
        "bank_name": session.bank_name,
        "status": session.status,
        "valid_until": str(session.valid_until) if session.valid_until else None,
        "last_sync": str(session.last_sync) if session.last_sync else None,
        "syncs_used_today": syncs_used,
        "syncs_remaining_today": syncs_remaining,
        "next_slot_available_at": next_slot_iso,
        "days_until_expiry": days_until_expiry,
        "expiring_soon": expiring_soon
    }
@router.post("/sync")
def sync_transactions(
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(database.get_current_user)
):
    """Podgląd transakcji z banku (bez zapisu) — max 4x/24h + debounce 60s"""
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Tylko admin może synchronizować")

    session = db.query(models.BankSession).filter(
        models.BankSession.user_id == current_user.id,
        models.BankSession.status == "active"
    ).first()

    if not session:
        raise HTTPException(status_code=404, detail="Brak aktywnego połączenia z bankiem")

    if _check_and_mark_expiry(db, session):
        raise HTTPException(
            status_code=401,
            detail="Sesja bankowa wygasła — połącz ponownie z ING w Ustawieniach."
        )

    # Throttling krótkoterminowy — min 60 sekund między KAŻDĄ próbą (nawet nieudaną).
    # Trzymany W PAMIĘCI (nie w last_sync!) — last_sync ma znaczyć WYŁĄCZNIE datę
    # ostatniego udanego IMPORTU (/import), używaną przez auto_import.sh do
    # auto-nadrabiania luki. Zapisywanie tu last_sync fałszowało tę datę przy
    # każdej, nawet nieudanej, próbie podglądu.
    now_utc = datetime.now(timezone.utc)
    last_attempt = _last_sync_attempt_at.get(session.id)
    if last_attempt:
        seconds_since_last = (now_utc - last_attempt).total_seconds()
        if seconds_since_last < 60:
            wait = int(60 - seconds_since_last)
            raise HTTPException(
                status_code=429,
                detail=f"Poczekaj jeszcze {wait} sekund przed kolejnym zapytaniem (ochrona przed spam)."
            )

    # Throttling PSD2 — max 4 dostępy do banku w kroczącym oknie 24h (wspólny licznik z /import)
    used_24h, _, next_slot_iso = _get_24h_quota(db, current_user.id)
    if used_24h >= 4:
        raise HTTPException(
            status_code=429,
            detail=f"Limit ING: maksymalnie 4 dostępy w oknie 24 godzin (import i podgląd łącznie). Użyto: {used_24h}/4."
        )

    # Zapisz próbę NATYCHMIAST (dla debounce, w pamięci) — niezależnie od wyniku
    _last_sync_attempt_at[session.id] = now_utc

    try:
        accounts = banking_service.get_session_accounts(session.session_id)
        if not accounts:
            raise HTTPException(status_code=404, detail="Brak kont w sesji")

        date_from = (datetime.now() - timedelta(days=30)).strftime("%Y-%m-%d")
        date_to = datetime.now().strftime("%Y-%m-%d")

        all_transactions = []
        for account in accounts:
            account_uid = account.get("uid")
            # Podgląd pokazuje max 5 transakcji — paginate=False (tylko
            # pierwsza strona), żeby nie zużywać budżetu ING na kolejne
            # strony, które i tak nie zostaną pokazane.
            txs, _ = banking_service.get_transactions(
                session.session_id, account_uid, date_from, date_to,
                paginate=False
            )
            all_transactions.extend(txs)

        ror_account = db.query(models.Account).filter(
            models.Account.user_id == current_user.id,
            models.Account.is_savings == False
        ).first()
        account_id = ror_account.id if ror_account else 1

        parsed = parse_ing_transactions(
            all_transactions, account_id,
            db=db, user_id=current_user.id
        )

        # SUKCES — zapisz wywołanie w oknie 24h + samonaprawa statusu
        _record_sync_log(db, current_user.id, "sync")
        today = datetime.now().date()
        session.sync_count_today = (session.sync_count_today or 0) + 1 if session.sync_count_date == today else 1
        session.sync_count_date = today
        session.status = "active"
        db.commit()

        used_after, rem_after, next_slot_after = _get_24h_quota(db, current_user.id)
        return {
            "status": "synced",
            "transactions_count": len(parsed),
            "syncs_used_today": used_after,
            "syncs_remaining_today": rem_after,
            "next_slot_available_at": next_slot_after,
            "preview": parsed[:5]
        }

    except HTTPException as e:
        # BŁĄD (np. 429 z ING) — last_sync już zapisany wyżej, licznik dzienny NIE rośnie.
        # Jeśli to zamknięta sesja (CLOSED_SESSION) — oznacz ją jako wygasłą, żeby
        # UI pokazał przycisk ponownego połączenia zamiast cicho powtarzać ten błąd.
        if _is_closed_session_error(e):
            _mark_session_expired(db, session)
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/import")
def import_transactions(
    date_from: str,
    date_to: str,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(database.get_current_user)
):
    """Importuje transakcje z banku do bazy za podany okres"""
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Tylko admin może importować")

    session = db.query(models.BankSession).filter(
        models.BankSession.user_id == current_user.id,
        models.BankSession.status == "active"
    ).first()

    if not session:
        raise HTTPException(status_code=404, detail="Brak aktywnego połączenia z bankiem")

    if _check_and_mark_expiry(db, session):
        raise HTTPException(
            status_code=401,
            detail="Sesja bankowa wygasła — połącz ponownie z ING w Ustawieniach."
        )

    # Throttling PSD2 — WSPÓLNY budżet 4 dostępy w kroczącym oknie 24h
    used_24h, _, _ = _get_24h_quota(db, current_user.id)
    if used_24h >= 4:
        raise HTTPException(
            status_code=429,
            detail=f"Limit ING: maksymalnie 4 dostępy w oknie 24 godzin (import i podgląd łącznie). Użyto: {used_24h}/4."
        )

    try:
        accounts = banking_service.get_session_accounts(session.session_id)
        if not accounts:
            raise HTTPException(status_code=404, detail="Brak kont w sesji")

        all_transactions = []
        session_uids = []
        import_complete = True
        for account in accounts:
            account_uid = account.get("uid")
            if account_uid:
                session_uids.append(account_uid)
            # Transakcje zaksięgowane. ING zwraca WYŁĄCZNIE status BOOK —
            # blokady kartowe NIE są dostępne jako transakcje PDNG (potwierdzone).
            # paginate=True (domyślne) — pobiera WSZYSTKIE strony, nie tylko
            # pierwszą (patrz komentarz w services/banking.get_transactions).
            txs, acc_complete = banking_service.get_transactions(
                session.session_id, account_uid, date_from, date_to
            )
            all_transactions.extend(txs)
            if not acc_complete:
                import_complete = False

        ror_account = db.query(models.Account).filter(
            models.Account.user_id == current_user.id,
            models.Account.is_savings == False
        ).first()
        account_id = ror_account.id if ror_account else 1

        # Zablokowane środki (blokady kartowe). NIE ma ich w /transactions (brak
        # PDNG) — są ukryte w saldach ING. Wzór (zwalidowany): blocked = ITBD +
        # limit_debetu − ITAV. Endpoint /balances ING jest OSTRO limitowany, więc
        # wołamy salda TYLKO dla RÓR (konto z debetem; oszczędnościowe mają
        # blocked=0). Mapowanie uid→konto zapamiętujemy raz (Account.enable_banking_uid)
        # przez /details, potem pomijamy /details. Błąd/limit NIE wywala importu.
        #
        # 1) Ustal uid RÓR: z cache jeśli aktualny w tej sesji, inaczej naucz z /details.
        ror_uid = None
        if ror_account and ror_account.enable_banking_uid in session_uids:
            ror_uid = ror_account.enable_banking_uid
        else:
            for uid in session_uids:
                try:
                    details = banking_service.get_account_details(uid)
                except HTTPException as e:
                    print(f"[BLOCKED] /details {uid[:8]}… nieudane: {e.detail}")
                    continue
                iban = (details.get("account_id") or {}).get("iban") or ""
                # ING zwraca IBAN (PL + BBAN); nasze konto trzyma sam BBAN.
                bban = iban[2:] if iban[:2].isalpha() else iban
                acct = banking_service.get_account_by_bban(db, bban, current_user.id)
                if acct:
                    acct.enable_banking_uid = uid  # zapamiętaj mapowanie
                    if ror_account and acct.id == ror_account.id:
                        ror_uid = uid
                        break  # mamy RÓR — nie wołaj /details dla reszty
            db.flush()

        # 2) Pobierz salda TYLKO dla RÓR i policz blokady.
        if ror_uid and ror_account:
            try:
                balances = banking_service.get_balances(ror_uid)
                limit = float(ror_account.overdraft_limit or 0)
                info = banking_service.compute_blocked_funds(balances, overdraft_limit=limit)
                if info["blocked"] is not None:
                    ror_account.blocked_funds = info["blocked"]
                if info["booked"] is not None:
                    ror_account.bank_booked_balance = info["booked"]
                    ror_account.bank_balance_updated_at = datetime.now()
                print(f"[BLOCKED] konto_id={ror_account.id} ({ror_account.name}): "
                      f"booked={info['booked']}({info['booked_type']}) "
                      f"available={info['available']}({info['avail_type']}) "
                      f"limit_debetu={limit} -> zablokowane={info['blocked']} zł")
            except HTTPException as e:
                print(f"[BLOCKED] Pominięto salda dla RÓR ({ror_uid[:8]}…): {e.detail}")
        else:
            print("[BLOCKED] Nie ustalono uid RÓR (brak mapowania/details) — pomijam salda.")

        parsed = parse_ing_transactions(
            all_transactions, account_id,
            db=db, user_id=current_user.id
        )

        imported = 0
        skipped = 0
        newly_imported_txs = []
        from utils import update_balance

        print(f"[IMPORT] Zakres {date_from} → {date_to}: "
              f"surowych z API={len(all_transactions)}, sparsowanych={len(parsed)}, "
              f"pominięto przy parsowaniu (transfery CRDT/błędy)={len(all_transactions) - len(parsed)}")

        for tx_data in parsed:
            ref = tx_data.get("reference") or ""
            tx_date = tx_data.get("date")
            if isinstance(tx_date, str) and tx_date:
                tx_date = date.fromisoformat(tx_date[:10])

            # Deduplikacja.
            # entry_reference (np. 'D202607220000004' = D+RRRRMMDD+dzienny numer)
            # jest unikalny W OBRĘBIE JEDNEGO KONTA, więc para
            # (account_id, bank_reference) jednoznacznie identyfikuje operację
            # ZAKSIĘGOWANĄ. Zalety względem sygnatury treści:
            #  - odporność na ZMIENNY OPIS: transakcje zagraniczne (Revolut/Dublin)
            #    dostają w opisie dopisywany kurs/kwotę walutową, który zmienia się
            #    między pobraniami → sygnatura treści je gubiła i tworzyła duplikaty,
            #  - odporność na kolizje MIĘDZYKONTOWE (ten sam ref na różnych kontach),
            #  - dwie różne identyczne płatności mają różne ref → obie wchodzą.
            #
            # Brak ref (np. blokada/pending, zanim ING nada entry_reference) →
            # fallback na sygnaturę treści, ale TYLKO wśród rekordów bez ref, żeby
            # nie kolidować z zaksięgowanymi.
            if ref:
                existing = db.query(models.Transaction).filter(
                    models.Transaction.account_id == tx_data["account_id"],
                    models.Transaction.bank_reference == ref,
                ).first()
            else:
                existing = db.query(models.Transaction).filter(
                    models.Transaction.account_id == tx_data["account_id"],
                    models.Transaction.date == tx_date,
                    models.Transaction.amount == tx_data["amount"],
                    models.Transaction.type == tx_data["type"],
                    models.Transaction.description == tx_data["description"],
                    models.Transaction.bank_reference.is_(None),
                ).first()

            if existing:
                skipped += 1
                print(f"[IMPORT] SKIP duplikat ref={ref!r} istn_ref={existing.bank_reference!r} "
                      f"{tx_date} {tx_data['amount']} {tx_data['type']} "
                      f"{tx_data['description'][:40]!r}")
                continue

            new_tx = models.Transaction(
                date=tx_date,
                amount=tx_data["amount"],
                description=tx_data["description"],
                type=tx_data["type"],
                status="zrealizowana",
                account_id=tx_data["account_id"],
                target_account_id=tx_data.get("target_account_id"),
                category_id=tx_data.get("category_id"),
                bank_reference=ref or None
            )
            db.add(new_tx)
            db.flush()

            # Zaktualizuj saldo
            update_balance(
                db,
                tx_data["account_id"],
                tx_data["amount"],
                tx_data["type"],
                tx_data.get("target_account_id"),
                is_reversal=False
            )

            imported += 1
            newly_imported_txs.append(new_tx)
            print(f"[IMPORT] ADD ref={ref!r} {tx_data['date']} "
                  f"{tx_data['amount']} {tx_data['type']} {tx_data['description'][:40]!r}")

        # Uzgodnij cele z realnym saldem kont oszczędnościowych (po zmianach sald).
        # Jeśli przelew wychodzący zjadł środki zarezerwowane na cele, obniż cele
        # od najnowszego, aż suma rezerwacji zrówna się z saldem.
        from services.goal import reconcile_savings_goals
        goal_adjustments = reconcile_savings_goals(db, current_user.id)

        # Automatyczne odhaczanie płatności cyklicznych pasujących do zaimportowanych wydatków
        from services.recurring_matcher import match_recurring_after_import
        recurring_matches = match_recurring_after_import(db, current_user.id, newly_imported_txs)

        # Zapisz wywołanie w kroczącym oknie 24h (oraz utrzymaj stary licznik dla kompatybilności)
        _record_sync_log(db, current_user.id, "import")
        today = datetime.now().date()
        if session.sync_count_date != today:
            session.sync_count_today = 0
            session.sync_count_date = today
        session.sync_count_today = (session.sync_count_today or 0) + 1
        session.sync_count_date = today

        # last_sync = data OSTATNIEGO PEŁNEGO importu — jeśli stronicowanie
        # zostało przerwane (import_complete=False), NIE przesuwamy jej:
        # auto_import.sh liczy lukę od last_sync, więc przesunięcie tutaj
        # ukryłoby brakujące transakcje przed auto-nadrabianiem (kolejny
        # import — ręczny albo nocny cron — sam dociągnie resztę dzięki
        # temu że "luka" formalnie nadal istnieje).
        if import_complete:
            session.last_sync = datetime.now()
        else:
            print(f"[IMPORT] Import NIEPEŁNY (stronicowanie przerwane) — "
                  f"last_sync NIE przesunięty, luka zostaje otwarta do "
                  f"kolejnego importu.")
        session.status = "active"  # samonaprawa, gdyby wcześniej był "expired"
        db.commit()

        used_after, rem_after, next_slot_after = _get_24h_quota(db, current_user.id)
        return {
            "status": "imported",
            "imported": imported,
            "skipped": skipped,
            "total": len(parsed),
            "goals_adjusted": len(goal_adjustments),
            "recurring_matched": len(recurring_matches),
            "syncs_used_today": used_after,
            "syncs_remaining_today": rem_after,
            "next_slot_available_at": next_slot_after,
            "period": f"{date_from} → {date_to}",
            "complete": import_complete
        }

    except HTTPException as e:
        db.rollback()
        # Jeśli to zamknięta sesja (CLOSED_SESSION) — oznacz ją jako wygasłą,
        # żeby UI pokazał przycisk ponownego połączenia (patrz /sync wyżej).
        if _is_closed_session_error(e):
            _mark_session_expired(db, session)
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))
