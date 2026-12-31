# CommanderCreator

Web para llevar tus mazos de Magic: The Gathering: pegas la lista, eliges el comandante y marcas las cartas que ya tienes. Muestra imágenes de Scryfall y precios de Card Kingdom.

## Publicar en GitHub Pages

1. Crea en GitHub un repositorio **público** llamado `CommanderCreator`, vacío (sin README).
2. Mueve `publicar.yml` a la carpeta `.github/workflows/` (créala si no existe). Desde PowerShell, en esta carpeta:
   ```powershell
   mkdir .github\workflows
   move publicar.yml .github\workflows\
   ```
   Luego sube todo:
   ```bash
   git init
   git add .
   git commit -m "CommanderCreator"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/CommanderCreator.git
   git push -u origin main
   ```
3. En el repositorio: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
   Es distinto a la web de Marvel, que usa "Deploy from a branch".
4. Ve a **Actions → Publicar web y precios → Run workflow**. La primera ejecución automática falla si Pages aún no estaba activado; es normal.
5. La web queda en `https://TU_USUARIO.github.io/CommanderCreator/`.

Cada `git push` publica los cambios. Además, la tarea se ejecuta sola todos los días para actualizar los precios.

## Cómo se usa

- **Nuevo mazo:** pega la lista o abre un archivo, revisa el comandante y el nombre, y crea el mazo.
- **Dos comandantes:** el segundo campo aparece solo si el primero admite pareja (Partner, Partner with, Partner—Character select de las Tortugas Ninja, Friends forever, Background y Doctor's companion).
- **Marcar:** el botón de cada carta. Si hay varias copias, usa − y +.
- **Cambiar versión:** toca la edición bajo el nombre (por ejemplo, `SPM 39`) y elige normal o foil.
- **Actualizar lista:** pega la lista nueva; las cartas que siguen conservan sus marcas.
- **Exportar:** faltantes, las que tienes o todo, para Moxfield o Card Kingdom.

Cada mazo tiene sus propias marcas. Si una carta ya está marcada en otro mazo, aparece "También en …".

## Precios

| Etiqueta | Significado |
|---|---|
| **CK** | Card Kingdom, edición exacta |
| **CK otra ed.** | Card Kingdom no vende esa edición: se muestra la más barata de la misma carta |
| **TCG** | Sin precio en Card Kingdom: TCGplayer, según Scryfall |

## Guardado y nube

Los mazos se guardan en el navegador. En **Nube** puedes usar el mismo token de GitHub (permiso `gist`) de la web de Marvel. Se crea un Gist privado aparte, `commander-creator.json`, así que las colecciones no se mezclan. El token queda solo en tu navegador: nunca lo escribas en los archivos del proyecto.

## Estructura

```
index.html, css/app.css      interfaz
js/core.js                   lectura de listas, comandantes, precios y fusión de datos
js/app.js                    pantallas, Scryfall y nube
scripts/update_prices.py     descarga diaria de precios de Card Kingdom
.github/workflows/publicar.yml   publica la web y los precios
sw.js                        uso sin conexión
tests/                       pruebas: node --test tests/*.mjs
```

Los precios no se guardan en el repositorio: la tarea los genera y los publica junto con la web.
Para verla en tu computador: `python -m http.server` en esta carpeta y abre `http://localhost:8000`.
