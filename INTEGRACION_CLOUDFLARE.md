# Integración Cloudflare — Dark Reset iOS 27UI

## Qué quedó conectado

- La pantalla de acceso ya no acepta una KEY por validación local: llama al Worker Cloudflare configurado en `OnlineLicenseManager.swift`.
- La sesión se almacena en Keychain y se comprueba online mediante `/api/v1/activate` y `/api/v1/check`.
- Se incorporó el proyecto del Worker completo en `CloudflareServer/`, incluyendo panel web, D1, KV, migraciones, scripts de publicación y pruebas.
- El panel de patches admite ahora paquetes `.ekpatch`, `.3105` y `.3106` como paquetes de formato empaquetado; los binarios `raw` siguen separados.

## Configuración

El cliente usa `https://darkrest-api-v2.darkreset.workers.dev`, igual que el proyecto de referencia. Si el Worker de tu cuenta usa otra URL, cambia `serverURL` en `ThreeOneOSSix/helpers/OnlineLicenseManager.swift` antes de compilar.

Desde `CloudflareServer/` instala dependencias, inicia sesión con Wrangler, configura los bindings/secretos descritos en `00_LEEME_PRIMERO_SERVIDOR_NUEVO.md`, aplica las migraciones D1 y publica con `npm run deploy`.

## Límite de esta integración

La autenticación KEY está conectada en la app. El panel Cloudflare conserva la subida/gestión de patches y acepta el formato de paquetes del proyecto iOS 27UI. **La pantalla de biblioteca cloud dentro de la app y la descarga/importación automática desde esa pantalla todavía no se han conectado**; los patches descargados desde el panel deben importarse por el flujo de importación de archivos de la app. No se declara una compilación IPA verificada: este entorno no dispone de Xcode/iOS SDK.
