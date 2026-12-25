# aplicacion-de-planificacion-diaria

PWA para planear el día: horario automático, pendientes, hábitos, metas y sincronización con Google Sheets.
Sin dependencias ni build.

## Probar en tu computadora

```bash
python3 -m http.server 8080
```

Abre `http://localhost:8080`. Pruebas del motor: `npm test`.

## Publicar

Sube la carpeta a cualquier hosting estático con HTTPS (GitHub Pages). El código queda público; tus datos no van en él.
Al cambiar la lista de archivos, sube la versión de `CACHE` en `sw.js`.

## Conectar Google Sheets (~10 min)

1. Crea una hoja de cálculo nueva llamada `Planificador`.
2. **Extensiones → Apps Script** y pega el contenido de `apps-script/Code.gs`.
3. **Configuración del proyecto**: elige tu zona horaria. En **Propiedades del script** agrega `CLAVE` con una contraseña larga y única.
4. **Implementar → Nueva implementación → Aplicación web**: ejecutar como *Yo*, acceso *Cualquier usuario*.
5. Autoriza los permisos (tu hoja y tu calendario) y copia la URL que termina en `/exec`.
6. En la app: **Más → Google → Configurar**, pega la URL y la clave. Repite en cada dispositivo.

Quien tenga la URL y la clave puede leer y cambiar tus datos: no las compartas.
Las pestañas `tareas`, `metas`, `habitos`, etc. son de consulta; la app usa la pestaña `estado`.

## Avisos en el celular

**Semana → Enviar avisos a Calendar** llena el calendario `Planificador` con los próximos 14 días (aviso 5 min antes).
Actívalo en la app de Google Calendar. Vuelve a enviarlo cuando cambie tu plan.

## Instalar en el celular

Abre la URL publicada → menú del navegador → **Agregar a pantalla de inicio** / **Instalar app**.
