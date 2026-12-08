# Book-Sync · Librish → Goodreads

Aplicación web local para sincronizar tu biblioteca de **Librish** (`librish.app`) hacia **Goodreads** (`goodreads.com`) de forma diferencial, evitando duplicados y sin guardar nunca tus contraseñas.

## Cómo funciona

1. **Lectura de Librish (vía navegador local con Playwright):**
   Abre `https://librish.app/app/library` en una ventana visible de navegador con perfil persistente (`data/browser-profile/`). Tú inicias sesión con tu método habitual (correo, Google, Apple) y la aplicación lee directamente tu biblioteca sincronizada desde el almacenamiento IndexedDB local de `librish.app` (`librish-web` / `library-cache`): títulos, autores, ISBN-10/13, estado de lectura, valoraciones en cuartos de estrella, fechas, estanterías personalizadas, notas y citas.
2. **Base de comparación de Goodreads (para evitar duplicados):**
   Puedes subir tu archivo `goodreads_library_export.csv` o usar el modo asistido que abre `goodreads.com/review/import` y captura la descarga automáticamente. El motor empareja libros por **ISBN-13**, **ISBN-10**, **conversión ISBN-10 ↔ ISBN-13** y **Título + Autor** (ignorando acentos y subtítulos).
3. **CSV oficial diferencial + subida asistida:**
   Revisa los libros **Nuevos** y **Modificados** (con comparativa campo a campo), elige exactamente cuáles incluir y genera el CSV con las 24 columnas oficiales de Goodreads (dividido automáticamente en lotes de 500 libros si tu biblioteca es grande). Luego puedes descargarlo o pulsar **Adjuntar en Goodreads (asistido)** para pre-cargar el archivo en `goodreads.com/review/import` y confirmar tú mismo con un clic.

## Puesta en marcha

```bash
npm install
# Opcional si prefieres usar Chromium de Playwright en lugar de Edge/Chrome instalado en Windows:
npm run install:browser

# Iniciar en modo desarrollo (servidor API en :3456 + interfaz web en :5173)
npm run dev
```

Abre **http://localhost:5173** en tu navegador.

### Modo producción (un solo proceso)

```bash
npm run build
npm start
```

Luego abre **http://localhost:3456**.

## Pruebas

```bash
npm test
npm run typecheck
```

## Privacidad y datos locales

Todos los snapshots, CSV generados y el perfil persistente del navegador se guardan únicamente en la carpeta local `data/` (ignorada por Git).
