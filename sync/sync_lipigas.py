"""Sincroniza el estado de los 64 cupones desde Lipigas hacia la planilla.

Uso:
    C:/Users/jhonores/AppData/Local/SB_Hermes/venv/Scripts/python.exe sync/sync_lipigas.py

El portal de Lipigas exige resolver reCAPTCHA Enterprise manualmente en el navegador
la primera vez (o cuando expire la sesion). El script abre Chrome con el perfil
persistente, espera a que #btnEnviar quede habilitado tras la validacion humana y
luego consulta los cupones pendientes y actualiza lipigas_estado via POST ?r=lipigas.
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
PERFIL_DIR = Path(r"C:\Users\jhonores\AppData\Local\Temp\opencode\lipi_perfil")

API_URL = (
    os.environ.get("CUPONES_API_URL")
    or "https://script.google.com/macros/s/AKfycbzVnDfBQ37QOxAfA3DH_seBPfouXeCTsbP8GGnnm3zo2RlDtKAyv5YivZiePulcbm6-vQ/exec"
)
API_TOKEN = os.environ.get("CUPONES_API_TOKEN") or "0e76022cdb7441a89add0318"


def api_get(ruta: str) -> dict:
    url = f"{API_URL}?r={ruta}&k={API_TOKEN}"
    with urllib.request.urlopen(url, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def api_post(ruta: str, payload: dict) -> dict:
    url = f"{API_URL}?r={ruta}&k={API_TOKEN}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "text/plain;charset=utf-8"},
        method="POST",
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


async def esperar_habilitado(pg, timeout_s: int = 180) -> bool:
    for _ in range(timeout_s):
        ok = await pg.evaluate(
            "() => { const b = document.getElementById('btnEnviar'); return !!b && !b.disabled; }"
        )
        if ok:
            return True
        await asyncio.sleep(1)
    return False


async def consultar_cupon(pg, codigo: str) -> str:
    await pg.fill("#MainContent_txtCupon", codigo)
    await pg.select_option("#MainContent_ddlProductos", PRODUCTO_ID)
    previo = await pg.inner_text("#MainContent_UpdatePanel1")
    await pg.click("#btnEnviar")
    for _ in range(20):
        await asyncio.sleep(0.5)
        actual = await pg.inner_text("#MainContent_UpdatePanel1")
        if actual != previo and codigo in actual:
            return extraer_estado(actual)
        if actual != previo and len(actual.strip()) > 10:
            return extraer_estado(actual)
    return extraer_estado(await pg.inner_text("#MainContent_UpdatePanel1"))


async def sincronizar(solo_disponibles: bool, limite: int | None) -> int:
    datos = api_get("list")
    if not datos.get("ok"):
        print("Error leyendo lista:", datos, file=sys.stderr)
        return 1

    cupones = datos.get("cupones", [])
    if solo_disponibles:
        cupones = [c for c in cupones if c.get("estado") == "DISPONIBLE"]
    if limite:
        cupones = cupones[:limite]

    if not cupones:
        print("No hay cupones para consultar.")
        return 0

    PERFIL_DIR.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(
            str(PERFIL_DIR),
            headless=False,
            channel="chrome",
            locale="es-CL",
            args=["--disable-blink-features=AutomationControlled"],
            viewport={"width": 960, "height": 950},
        )
        pg = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await pg.goto(LIPIGAS_URL, wait_until="domcontentloaded", timeout=60000)
        await pg.wait_for_selector("#btnEnviar", timeout=30000)

        habilitado = await esperar_habilitado(pg, timeout_s=3)
        if not habilitado:
            print(
                "Completa el reCAPTCHA manualmente en la ventana de Chrome para habilitar Consultar..."
            )
            habilitado = await esperar_habilitado(pg, timeout_s=180)
        if not habilitado:
            print("Tiempo agotado esperando validacion humana.", file=sys.stderr)
            await ctx.close()
            return 2

        ok_count = 0
        for idx, c in enumerate(cupones, 1):
            codigo = c["codigo"]
            if not await esperar_habilitado(pg, timeout_s=5):
                print(f"[{idx}/{len(cupones)}] Boton deshabilitado; esperando validacion...")
                if not await esperar_habilitado(pg, timeout_s=180):
                    print("Sesion expirada sin revalidacion.", file=sys.stderr)
                    break
            estado = await consultar_cupon(pg, codigo)
            res = api_post("lipigas", {"codigo": codigo, "estado": estado})
            ok_count += 1 if res.get("ok") else 0
            print(f"[{idx}/{len(cupones)}] {codigo} -> {estado} (API ok={res.get('ok')})")
            await asyncio.sleep(1.0)

        await ctx.close()
        print(f"Sincronizados {ok_count}/{len(cupones)} cupones.")
        return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Sincroniza cupones con portal Lipigas.")
    parser.add_argument(
        "--todos",
        action="store_true",
        help="Consultar los 64 cupones (por defecto solo los DISPONIBLE).",
    )
    parser.add_argument("--limite", type=int, default=None, help="Limitar cantidad de consultas.")
    args = parser.parse_args()
    return asyncio.run(sincronizar(solo_disponibles=not args.todos, limite=args.limite))


if __name__ == "__main__":
    raise SystemExit(main())
