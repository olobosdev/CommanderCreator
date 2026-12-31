#!/usr/bin/env python3
"""
Descarga la lista de precios pública de Card Kingdom y la divide en archivos pequeños para la web.

Salida (carpeta data/, no se guarda en el repositorio: se publica directo en GitHub Pages):
  data/meta.json          fecha y totales
  data/cheapest.json      { nombre normalizado: precio más bajo entre todas las ediciones }
  data/prices/XX.json     { scryfall_id: [normal, foil, enlace normal, enlace foil] }
                          XX = dos primeros caracteres del scryfall_id

Solo usa la biblioteca estándar. Si Card Kingdom falla, se conservan los precios del día anterior.
"""
import json
import os
import re
import sys
import unicodedata
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone

CK_PRICELIST = os.environ.get("CK_PRICELIST", "https://api.cardkingdom.com/api/v2/pricelist")
OUT = os.environ.get("OUT_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data"))
UA = "CommanderCreator/1.0 (+https://github.com)"
PREFIX = "https://www.cardkingdom.com/"
# Productos que no sirven para jugar: no cuentan para "la edición más barata"
NOT_PLAYABLE = re.compile(r"collectors? ed|collector's edition$|international edition|world champ|art series|art card|oversize|token", re.I)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def is_true(v):
    return v is True or str(v).lower() in ("true", "1", "yes")


def name_key(name):
    """Igual que nameKey() en js/core.js."""
    name = re.split(r"\s*//\s*", re.sub(r"\s*\([^)]*\)\s*$", "", name))[0]
    s = "".join(c for c in unicodedata.normalize("NFD", name) if not "\u0300" <= c <= "\u036f")
    s = re.sub("[’`´]", "'", s.lower())
    return re.sub(r"[^a-z0-9/]+", " ", s).strip()


def fetch():
    req = urllib.request.Request(CK_PRICELIST, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as r:
        j = json.load(r)
    return j if isinstance(j, list) else j.get("data", [])


def build(rows):
    cards, cheap, cheap_foil = {}, {}, {}
    for r in rows:
        try:
            price = float(r.get("price_retail") or 0)
        except (TypeError, ValueError):
            continue
        if price <= 0:
            continue
        foil = is_true(r.get("is_foil"))
        url = (r.get("url") or "").replace(PREFIX, "").lstrip("/")
        sid = r.get("scryfall_id")
        if sid:
            row = cards.setdefault(sid, [None, None, None, None])
            i = 1 if foil else 0
            if row[i] is None or price < row[i]:   # variantes repetidas: la más barata
                row[i], row[i + 2] = price, url or None
        label = f"{r.get('edition') or ''}|{r.get('name') or ''}|{r.get('variation') or ''}"
        if r.get("name") and not any(NOT_PLAYABLE.search(x) for x in label.split("|")):
            k, target = name_key(r["name"]), cheap_foil if foil else cheap
            if k and price < target.get(k, 1e9):
                target[k] = price
    for k, v in cheap_foil.items():                # cartas que solo existen en foil
        cheap.setdefault(k, v)
    return cards, cheap


def dump(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def main():
    try:
        cards, cheap = build(fetch())
        if not cards:
            raise ValueError("la lista llegó vacía")
    except Exception as e:  # noqa: BLE001
        kept = os.path.exists(os.path.join(OUT, "meta.json"))
        log(f"Aviso: falló Card Kingdom ({e}).", "Se conservan los precios anteriores." if kept else "La web usará TCGplayer.")
        print(f"::warning::No se pudieron actualizar los precios de Card Kingdom: {e}")
        return
    os.makedirs(os.path.join(OUT, "prices"), exist_ok=True)
    shards = defaultdict(dict)
    for sid, row in cards.items():
        shards[sid[:2]][sid] = row
    for i in range(256):
        dump(os.path.join(OUT, "prices", f"{i:02x}.json"), shards.get(f"{i:02x}", {}))
    dump(os.path.join(OUT, "cheapest.json"), cheap)
    dump(os.path.join(OUT, "meta.json"), {
        "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "cards": len(cards), "names": len(cheap)})
    log(f"Listo: {len(cards)} ediciones y {len(cheap)} nombres con precio.")


if __name__ == "__main__":
    main()
