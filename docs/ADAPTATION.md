# Adaptación y verificación

Base actual: ZimengXiong/ExcaliDash 0.8.0, commit `24a6137f57e8cfa67abf8054e2bb8bd44eb176d9`. Adaptación inicial realizada sobre 0.6.6.
El [inventario del tag](upstream-inventory.json) registra los 676 archivos originales. Las [notas de 0.8.0](upstream-release-0.8.0.md) distinguen los cambios adaptados a Sites de los que se conservan solo como referencia.
En la adaptación inicial se reutilizaron sin cambios 127 de los 135 archivos
originales de frontend/src; se añadieron el transporte Sites y el backend de Workers.
upstream-backend y upstream-docs conservan las referencias originales y sus pruebas.

| Área original | Adaptación | Comprobación |
|---|---|---|
| React/Vite/Excalidraw | SPA original, assets locales, routing original | Dashboard/editor en navegador, compilación y TypeScript |
| Express | Adaptador REST en Worker con los contratos usados por el frontend | 16 grupos de integración D1/R2 |
| Prisma/SQLite | Metadatos D1, migraciones Drizzle | Colecciones, ownership, CAS simultáneo, biblioteca y preferencias |
| S3/SQLite blobs | R2, descarga autorizada por dibujo | Bytes, duplicación con imágenes y aislamiento |
| Auth local/OIDC | Identidad ChatGPT Sites, audiencia privada | Identidad ausente devuelve 401 en modo producción; usuario ajeno 404 |
| Colecciones | CRUD, papelera y dibujos sin organizar | Interfaz e integración |
| Historial | Escenas inmutables R2, referencias D1 | Lectura, vista previa y restauración reversible |
| Socket.IO | Polling HTTP autenticado y reconciliación original | Dos sesiones de navegador; 17 pruebas de reconciliación |
| Exportar .excalidraw/SVG/PNG | Código Excalidraw original | Regresiones de editor; exportación .excalidraw en navegador |
| Respaldo .excalidash | ZIP compatible con manifiesto v1, imágenes embebidas | Exportar, verificar y reimportar en usuario distinto |
| Importación individual/legacy JSON/ZIP | Utilidades originales del frontend | Contrato POST drawings e importación de respaldo |
| Compartir público/permisos externos | Deshabilitado explícitamente en la edición privada | Mensaje explicativo; no se crean enlaces que aparenten dar acceso |
| Contraseñas, SMTP, admin/API keys, autoupdate | Sustituidos por la gestión de Sites o no expuestos | No se inventan credenciales ni se desactiva auth |
| SQLite directo, mantenimiento de blobs/GC, backups programados | No trasladados | Documentados como límites; conservar exportación compatible |

Verificación inicial: 38 pruebas del frontend en cinco archivos (37 regresiones
originales y una prueba del nuevo transporte), con el mock del transporte actualizado
y la prueba de sharing original aplicada al componente
retenido. tests/adapter.integration.mjs prueba el backend en Miniflare con D1/R2
reales emulados y el fallback de identidad de desarrollo desactivado. El resultado
se guarda en tests/adapter-results.json. No se ejecuta la suite del backend Node
contra Workers: sus dependencias Prisma/Express describen el runtime anterior.

La vista previa comprobó creación de colección, edición y autoguardado, sincronización entre dos sesiones sin recarga, vista previa/restauración de historial y el mensaje de exportación .excalidraw. Los bytes del respaldo ZIP se verificaron automáticamente. Se corrigieron UUID en HTTP, el contexto RSC innecesario para una SPA y la repetición de avisos de restauración al recargar.

La vista previa usa una identidad QA solo en desarrollo. La autenticación real
de ChatGPT y la provisión de recursos de producción corresponden al despliegue
privado de Sites; no se atribuye esa identidad de prueba al usuario real.

La sincronización HTTP tiene latencia aproximada de 1 segundo y no equivale a
Socket.IO a 60 fps. Solo se prueba
la cuenta personal en varias sesiones; no se afirma colaboración pública multiusuario.
Los ajustes del lienzo guardados por otra sesión se aplican en vivo, salvo los que tengan un cambio local sin guardar.
El historial se conserva hasta borrar permanentemente el dibujo. Los respaldos
compatibles con upstream contienen el estado actual, no todo el historial.

## Guardado y colaboración

El editor guarda con `PATCH /api/drawings/:id/scene`: elementos nuevos o cambiados,
`removedIds`, `moves` y `check` (número de elementos y suma de versiones) sobre
`baseVersion`. `server/scene.ts` aplica el cambio a la escena guardada. Si la versión
no coincide responde `409 VERSION_CONFLICT`; si el resultado no encaja,
`409 DELTA_MISMATCH`, y el editor reintenta con un PUT completo. Ambos incluyen
`currentVersion`.

Todas las revisiones pasan por `commitScene` en `server/api.ts`: escriben un objeto
nuevo en R2 y, en un mismo batch D1, el snapshot, el CAS de versión y un evento. El
evento es `scene-delta` con los cambios o, si superan 512 KB o es un guardado completo,
`scene-saved` solo con la versión. Lleva la sesión emisora (`X-Socket-Id`), que no
relee sus propios guardados.

`frontend/src/api/sitesSocket.ts` imita Socket.IO sobre HTTP: sondea
`GET /drawings/:id/events` cada segundo, que devuelve eventos y versión actual leídos
en la misma transacción. Si aparece una versión sin su delta, lee la escena guardada,
como máximo cada 5 segundos. No transmite `visible-bounds`, por lo que el modo de
seguimiento no se ofrece.

Renombrar o mover un dibujo no cambia su versión, porque invalidaría la base de un
editor abierto. Guardar una miniatura tampoco crea versión ni historial: sustituye el
objeto R2 de la revisión actual y se descarta (`skipped`) si `expectedVersion` ya no es
la vigente. Restaurar una versión da a cada elemento una revisión superior y marca como
borrados los posteriores, para que otra pestaña no los reintroduzca.

El estilo predeterminado de formas nuevas se guarda en las preferencias de la cuenta o
en `appState.defaultElementStyle` del dibujo; un guardado normal lo conserva y `null` lo
borra.

## Localización

La interfaz usa el sistema de traducción de upstream en `frontend/src/i18n/`: inglés,
francés, español, alemán, japonés y chino simplificado, todos completos. En la primera
visita se usa `navigator.language`; una preferencia guardada tiene prioridad y se
sincroniza con `/api/auth/preferences`. Settings guarda el código de idioma de
Excalidraw (`es-ES`), que `resolveLocale` convierte en el de la aplicación (`es`).

Los textos propios de Sites están en `frontend/src/i18n/sites/`, un módulo por idioma,
y `frontend/src/i18n/registry.ts` los une a los de upstream. `en.ts` define las claves
(`sites.*` y `errors.<CODE>`) y TypeScript falla si falta una en otro idioma. No se
editan los archivos de `frontend/src/i18n/locales/`, que son de upstream. Los valores
admiten `{name}` y plurales `{count, plural, one {...} other {...}}`.

En componentes se usa `t` de `useLocale()`; fuera de React, `translateCurrent`.
`frontend/src/i18n/format.ts` formatea fechas y tiempos relativos. En las pruebas,
`LocaleTestProvider` (`frontend/tests/helpers/locale.tsx`) permite elegir idioma.

Los errores del adaptador devuelven `{ error, code }`, con `error` en inglés. El
catálogo está en `server/error-codes.ts` y el tipo `ApiErrorMessage` impide compilar
textos sin código. `localizeApiError`, en `frontend/src/api/client.ts`, pone la
traducción de `errors.<CODE>` en `message`, que es el campo que leen los componentes de
upstream; también decodifica los errores JSON recibidos como Blob. Sin un código
conocido se conserva el texto del servidor. `frontend/tests/sites-i18n.test.tsx`
comprueba que cada código tenga traducción en todos los idiomas.

Algunos mensajes de importación y exportación siguen en inglés porque upstream no los
traduce. Tampoco se traducen los nombres creados por el servidor (`"Untitled Drawing"`,
`" (copy)"`) ni el contenido del usuario.

## Editor Excalidraw

El editor se fija exactamente a `@excalidraw/excalidraw@0.18.0-6917251`, build de
excalidraw.com del 17 de diciembre de 2026, commit
`69172518099dde53f96febec45971759576f4c3a` de la rama `release`, canal npm `next`.
Este pin es independiente del rango `^0.18.1` de ExcaliDash 0.8.0. Incluye notas
adhesivas, Bucket Fill y selección con lazo; React permanece en 18.3.1. El conversor
Mermaid pasa a 3.6.0 como dependencia del editor.

Las miniaturas (importación, dashboard y guardado del editor) y las diapositivas usan
`exportScene({ type, data, config })`: el editor fijado no exporta `exportToSvg`,
`exportToCanvas` ni `exportToBlob`. Las miniaturas conservan las imágenes, el tema
claro, el padding 10 y las fuentes embebidas; dashboard y editor mantienen la
transparencia para el fondo predeterminado. Se muestran en un `<img>`, porque el
Worker no sanea el SVG. La prop `onExcalidrawAPI` sustituye a `excalidrawAPI` y admite
`null` al desmontar, dejando la API y su estado de disponibilidad limpios.

La colaboración, la detección de cambios salientes y la reconciliación del guardado
comparan el contenido JSON completo cuando `version`, `versionNonce` y `updated`
coinciden. La firma ordena las claves de objetos, conserva el orden de arrays y
excluye esos metadatos de revisión. Así detecta cambios en `baseHeight`,
`baseFontSize`, `labelPosition`, `polygon`, `strokeOptions` y bindings con
`mode`/`fixedPoint`, sin mantener una lista cerrada de campos.

El bloque `editor` de `upstream.json` registra paquete, versión, repositorio, rama,
canal, SHA completo, `releasedAt`, `productionVersion`, `productionVersionUrl`,
integridad npm y política `manual-reviewed`. Los campos de ExcaliDash no cambian.
`npm run check:editor-upstream -- --offline` comprueba el pin y la integridad contra
el manifiesto y lockfile del frontend; una discrepancia termina con código 1 y
falla CI. Sin `--offline`, también informa de excalidraw.com y npm `next`: la deriva
o un fallo de red no fallan el check si la consistencia local es correcta.

`GET /api/system/editor` exige identidad Sites (401 sin ella) y devuelve
`{ pinned, upstream, status, checkedAt, sourceUrl }`. `upstream` es `null` si no se
puede comprobar. `status` es `match` si coincide el hash corto, `newer` si el hash
es distinto y la fecha posterior, `different` en los demás casos válidos, o
`unavailable` ante un fallo. La única petición saliente del adaptador consulta
`https://excalidraw.com/version.json` desde el servidor, sin cookies ni datos del
usuario y con timeout de 3 segundos. La caché local de cada isolate dura 15 minutos
para resultados válidos y 60 segundos para fallos; la respuesta HTTP sigue siendo
`no-store`. Las demás respuestas `/api/system/*` no cambian.

Settings → Advanced añade la fila «Excalidraw editor»: el badge usa
`import.meta.env.VITE_EXCALIDRAW_VERSION`, inyectado por `frontend/vite.config.ts`
desde el paquete instalado. El estado se solicita al abrir Advanced por primera
vez, muestra carga, coincidencia, versión posterior, diferente o no disponible,
y enlaza los commits a GitHub; el navegador no consulta terceros para compararlos.
La fila de autenticación gestionada muestra «Authentication — Managed by ChatGPT
Sites» sin botón Disable; el modo local conserva sus controles.

Las regresiones cubren miniaturas, registro y desmontaje de la API, nuevos campos
en sincronización/guardado y estados de Advanced en `frontend/tests/`.
`tests/adapter.integration.mjs` cubre comparación, caché, timeout, fallos y acceso
autenticado. El [procedimiento de actualización](UPDATES.md#actualizar-el-editor-excalidraw)
exige respaldo antes de publicar: volver a un editor anterior no garantiza conservar
los datos cuando los dibujos ya contienen tipos de elemento nuevos.
