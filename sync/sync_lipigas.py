"""Sincroniza el estado de los cupones desde el portal de Lipigas hacia la planilla.

Automatiza el reCAPTCHA con la extension NopeCHA cargada en Chromium (sin clics
humanos). El portal pide un token nuevo por cada consulta, asi que el ciclo es:
resolver captcha -> esperar Consultar habilitado -> consultar -> guardar en la API.

Uso:
    python sync/sync_lipigas.py                # solo cupones DISPONIBLE
    python sync/sync_lipigas.py --todos        # los 64
    python sync/sync_lipigas.py --limite 3     # prueba corta
    python sync/sync_lipigas.py --manual       # sin extension, captcha a mano
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

from playwright.async_api import async_playwright

LIPIGAS_URL = "https://aplicaciones.lipigas.cl/cupones/"
PRODUCTO_ID = "1215"
PERFIL_DIR = Path(r"C:\Users\jhonores\AppData\Local\Temp\opencode\lipi_nopecha")
EXT_DIR = Path(__file__).resolve().parent / "nopecha"

API_URL = (
    os.environ.get("CUPONES_API_URL")
    or "https://script.google.com/macros/s/AKfycbzVnDfBQ37QOxAfA3DH_seBPfouXeCTsbP8GGnnm3zo2RlDtKAyv5YivZiePulcbm6-vQ/exec"
)
API_TOKEN = os.environ.get("CUPONES_API_TOKEN") or "0e76022cdb7441a89add0318"

LOG_DIR = Path(__file__).resolve().parent / "log"
_log_path: Path | None = None


def digo(texto: str) -> None:
    if sys.stdout is not None:
        print(texto, flush=True)
    if _log_path:
        try:
            with _log_path.open("a", encoding="utf-8") as f:
                f.write(texto + "\n")
        except Exception:
            pass


def api_get(ruta: str) -> dict:
    url = f"{API_URL}?r={ruta}&k={API_TOKEN}"
    with urllib.request.urlopen(url, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def api_post(ruta: str, payload: dict) -> dict:
    url = f"{API_URL}?r={ruta}&k={API_TOKEN}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url, data=data, headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def extraer_estado(texto_panel: str) -> str:
    limpio = " ".join(texto_panel.split())
    if not limpio:
        return "SIN_RESPUESTA"
    if re.search(r"canjead|utilizad|usado|ocupad", limpio, re.IGNORECASE):
        return f"CANJEADO | {limpio[:140]}"
    if re.search(r"disponible|vigente|activo|habilitado", limpio, re.IGNORECASE):
        return f"DISPONIBLE | {limpio[:140]}"
    if re.search(r"vencid|caducad|expirad", limpio, re.IGNORECASE):
        return f"VENCIDO | {limpio[:140]}"
    return limpio[:160]


def es_canjeado(estado: str) -> bool:
    return estado.startswith("CANJEADO") or estado.startswith("VENCIDO")


async def habilitado(pg) -> bool:
    return await pg.evaluate(
        "() => { const b=document.getElementById('btnEnviar'); return !!b && !b.disabled; }"
    )


async def resolver_captcha(pg, intentos: int = 3) -> bool:
    """NopeCHA resuelve el reto; aqui solo se le da el clic inicial y se espera."""
    for intento in range(1, intentos + 1):
        if await habilitado(pg):
            return True
        try:
            caja = await pg.evaluate(
                """() => { const f=document.querySelector('#recaptcha_gcp iframe');
                    if (!f) return null; const r=f.getBoundingClientRect();
                    return {x: r.x + 28, y: r.y + r.height / 2}; }"""
            )
            if caja:
                await pg.mouse.move(caja["x"], caja["y"])
                await pg.mouse.click(caja["x"], caja["y"])
        except Exception:
            pass
        for _ in range(60):
            if await habilitado(pg):
                return True
            await asyncio.sleep(1)
        digo(f"  captcha sin resolver (intento {intento}/{intentos})")
        await pg.reload(wait_until="domcontentloaded")
        await pg.wait_for_selector("#btnEnviar", timeout=30000)
        await asyncio.sleep(2)
    return False


async def consultar_cupon(pg, codigo: str) -> str | None:
    try:
        await pg.fill("#MainContent_txtCupon", codigo, timeout=15000)
        await pg.select_option("#MainContent_ddlProductos", PRODUCTO_ID, timeout=10000)
        previo = await pg.inner_text("#MainContent_UpdatePanel1", timeout=15000)
        await pg.click("#btnEnviar", timeout=15000)
        for _ in range(30):
            await asyncio.sleep(0.5)
            actual = await pg.inner_text("#MainContent_UpdatePanel1", timeout=15000)
            if re.search(r"reCAPTCHA", actual, re.IGNORECASE):
                return None
            if actual != previo and len(actual.strip()) > 10:
                return extraer_estado(actual)
        final = await pg.inner_text("#MainContent_UpdatePanel1", timeout=15000)
        if re.search(r"reCAPTCHA", final, re.IGNORECASE):
            return None
        return extraer_estado(final)
    except Exception:
        return None


async def sincronizar(solo_disponibles: bool, limite: int | None, manual: bool) -> int:
    datos = api_get("list")
    if not datos.get("ok"):
        digo(f"Error leyendo lista: {datos}")
        return 1

    cupones = datos.get("cupones", [])
    if solo_disponibles:
        cupones = [c for c in cupones if c.get("estado") == "DISPONIBLE"]
    if limite:
        cupones = cupones[:limite]
    if not cupones:
        digo("No hay cupones para consultar.")
        return 0

    PERFIL_DIR.mkdir(parents=True, exist_ok=True)
    args = ["--disable-blink-features=AutomationControlled", "--window-position=-2500,0", "--window-size=1000,1000"]
    if not manual and EXT_DIR.exists():
        args += [f"--disable-extensions-except={EXT_DIR}", f"--load-extension={EXT_DIR}"]

    async with async_playwright() as p:
        try:
            ctx = await p.chromium.launch_persistent_context(
                str(PERFIL_DIR), headless=False, locale="es-CL",
                viewport={"width": 960, "height": 950}, args=args,
            )
        except Exception as err:
            digo(f"No se pudo abrir el navegador (¿otra corrida en curso?): {str(err)[:120]}")
            return 3
        pg = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await pg.goto(LIPIGAS_URL, wait_until="domcontentloaded", timeout=60000)
        await pg.wait_for_selector("#btnEnviar", timeout=30000)

        resueltos = 0
        fallos_seguidos = 0
        for idx, c in enumerate(cupones, 1):
            codigo = c["codigo"]
            if not await resolver_captcha(pg):
                fallos_seguidos += 1
                digo(f"[{idx}/{len(cupones)}] {codigo} -> sin captcha, se salta")
                if fallos_seguidos >= 3:
                    digo("  tres fallos seguidos de captcha; se corta aqui.")
                    break
                continue
            fallos_seguidos = 0
            estado = await consultar_cupon(pg, codigo)
            if not estado:
                fallos_seguidos += 1
                digo(f"[{idx}/{len(cupones)}] {codigo} -> sin respuesta, se salta")
                try:
                    await pg.reload(wait_until="domcontentloaded", timeout=60000)
                    await pg.wait_for_selector("#btnEnviar", timeout=30000)
                except Exception:
                    pass
                if fallos_seguidos >= 3:
                    digo("  tres fallos seguidos; se corta aqui.")
                    break
                continue
            try:
                res = api_post("lipigas", {"codigo": codigo, "estado": estado})
            except Exception as err:
                res = {"ok": False, "error": str(err)[:80]}
            resueltos += 1 if res.get("ok") else 0
            digo(f"[{idx}/{len(cupones)}] {codigo} -> {estado[:90]} (api ok={res.get('ok')})")
            await asyncio.sleep(0.8)

        await ctx.close()
        digo(f"Sincronizados {resueltos}/{len(cupones)}.")
        return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Sincroniza cupones con el portal Lipigas.")
    parser.add_argument("--todos", action="store_true", help="Consultar los 64 cupones.")
    parser.add_argument("--limite", type=int, default=None, help="Limitar cantidad de consultas.")
    parser.add_argument("--manual", action="store_true", help="Sin extension; captcha a mano.")
    parser.add_argument("--auto", action="store_true", help="Modo tarea programada: escribe log.")
    args = parser.parse_args()
    if args.auto:
        import datetime
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        global _log_path
        _log_path = LOG_DIR / f"{datetime.date.today():%Y-%m-%d}.log"
        digo(f"--- inicio {datetime.datetime.now():%Y-%m-%d %H:%M:%S}")
    return asyncio.run(sincronizar(not args.todos, args.limite, args.manual))


if __name__ == "__main__":
    raise SystemExit(main())

