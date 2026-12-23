from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
import models, database, auth
from routers import auth as auth_router
from routers import finance as finance_router
from routers import recurring as recurring_router
from collections import defaultdict
from datetime import datetime, timedelta
from routers import banking as banking_router

# Prosta implementacja rate limiting
login_attempts = defaultdict(list)

def get_client_ip(request: Request) -> str:
    """Zwraca prawdziwy adres IP klienta z uwzględnieniem Cloudflare i nginx."""
    cf_ip = request.headers.get("cf-connecting-ip")
    if cf_ip:
        return cf_ip.strip()
    xff = request.headers.get("x-forwarded-for")
    if xff:
        first_ip = xff.split(",")[0].strip()
        if first_ip:
            return first_ip
    return request.client.host if request.client else "unknown"

def check_rate_limit(ip: str, limit: int = 5, window: int = 60) -> bool:
    """Sprawdza czy IP przekroczył limit prób w danym oknie czasowym"""
    now = datetime.now()
    cutoff = now - timedelta(seconds=window)
    # Okresowe czyszczenie wygasłych kluczy, aby słownik nie rósł w pamięci
    if len(login_attempts) > 1000:
        stale_ips = [k for k, v in list(login_attempts.items()) if not any(t > cutoff for t in v)]
        for k in stale_ips:
            login_attempts.pop(k, None)
    recent = [t for t in login_attempts.get(ip, []) if t > cutoff]
    if len(recent) >= limit:
        login_attempts[ip] = recent
        return False
    recent.append(now)
    login_attempts[ip] = recent
    return True

# Inicjalizacja bazy
models.Base.metadata.create_all(bind=database.engine)

app = FastAPI()

# Rate limiting middleware
@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    if request.url.path == "/token" and request.method == "POST":
        client_ip = get_client_ip(request)
        # Lokalne wywołania (np. auto_import.sh na 127.0.0.1 bez nagłówków proxy)
        # nie są blokowane przez zewnętrzne próby logowania
        is_local_direct = (
            client_ip in ("127.0.0.1", "::1")
            and not request.headers.get("cf-connecting-ip")
            and not request.headers.get("x-forwarded-for")
        )
        if not is_local_direct and not check_rate_limit(client_ip, limit=5, window=60):
            print(f"🚫 BLOCKED IP: {client_ip}")
            return JSONResponse(
                status_code=429,
                content={"detail": "Zbyt wiele prób logowania. Spróbuj za 1 minutę."}
            )
    response = await call_next(request)
    return response

# Security Headers Middleware
@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers['Content-Security-Policy'] = (
        "default-src 'self'; "
        "script-src 'self' https://unpkg.com https://cdn.jsdelivr.net https://cdn.tailwindcss.com 'unsafe-eval'; "
        "style-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://fonts.googleapis.com; "
        "img-src 'self' data: https:; "
        "font-src 'self' data: https://fonts.gstatic.com; "
        "connect-src 'self'; "
        "frame-ancestors 'none';"
    )
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['X-XSS-Protection'] = '1; mode=block'
    response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    return response

# Dołączamy routery
app.include_router(auth_router.router)
app.include_router(finance_router.router)
app.include_router(recurring_router.router)
app.include_router(banking_router.router)

print("--- SYSTEM STARTUP: WERSJA MODULARNA ---")

# Tworzenie admina przy starcie
@app.on_event("startup")
def create_default_user():
    db = database.SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "admin").first()
        if not user:
            print("--- TWORZENIE UŻYTKOWNIKA ADMIN ---")
            hashed_pwd = auth.get_password_hash("admin")
            new_user = models.User(username="admin", hashed_password=hashed_pwd)
            db.add(new_user)
            db.commit()
    finally:
        db.close()

# Pliki statyczne (Frontend)
app.mount("/static", StaticFiles(directory="static"), name="static")

@app.get("/")
async def read_index():
    return FileResponse(
        'static/index.html',
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
        }
    )

@app.get("/register")
async def read_register():
    return FileResponse('static/register.html')

@app.get("/privacy")
async def privacy():
    return FileResponse('static/privacy.html')

@app.get("/terms")
async def terms():
    return FileResponse('static/terms.html')

@app.get("/sw.js")
async def service_worker():
    # Service Worker MUSI być zawsze świeży. Bez jawnego Cache-Control
    # Cloudflare domyślnie nakłada max-age=14400 (4h) na pliki .js, co
    # na iOS/Safari powoduje, że przeglądarka przez 4h w ogóle NIE pyta
    # serwera o nową wersję sw.js — aktualizacja PWA (nowy kod, nowe
    # bumpy ?v=) jest wtedy niewidoczna dla usera mimo udanego deployu.
    return FileResponse(
        'static/sw.js',
        media_type='application/javascript',
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
        }
    )
