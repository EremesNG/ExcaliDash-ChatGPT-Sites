import type { SitesMessages } from "./en";

export const es: SitesMessages = {
  "sites.share.title": "Site personal",
  "sites.share.drawingNotice":
    "Esta aplicación es privada y está vinculada a tu cuenta de ChatGPT. Abre el mismo dibujo en otra sesión con tu cuenta para sincronizar los cambios. Los enlaces para compartir con otras personas no están disponibles en esta edición privada.",
  "sites.share.collectionNotice":
    "Las colecciones pertenecen a tu cuenta de ChatGPT. No se puede compartir con otras personas en esta edición privada.",
  "sites.auth.title": "Autenticación",
  "sites.auth.managed": "Gestionada por ChatGPT Sites",
  "sites.legacyImport.description":
    "Importa archivos .excalidraw, JSON antiguo o ZIP. Primero debes exportar las bases de datos SQLite desde ExcaliDash original.",
  "sites.history.retention":
    "Las versiones se conservan hasta que se elimine el dibujo de forma permanente",
  "sites.grid.step": "Paso de la cuadrícula",
  "sites.avatar.label": "Foto de perfil de {name}",
  "sites.editor.title": "Editor de Excalidraw",
  "sites.editor.checking": "Comprobando excalidraw.com…",
  "sites.editor.failed": "No se pudo comprobar excalidraw.com",
  "sites.editor.unavailable":
    "No se pudo comprobar excalidraw.com · versión fijada",
  "sites.editor.match": "Misma compilación que excalidraw.com · versión",
  "sites.editor.newer": "excalidraw.com usa una compilación más reciente",
  "sites.editor.different": "excalidraw.com usa una compilación diferente",
  "sites.editor.update": "actualización disponible",
  "sites.editor.commitLink":
    "Commit {commit} en GitHub (se abre en una pestaña nueva)",
  "errors.INVALID_NAME": "El nombre no es válido",
  "errors.REQUEST_TOO_LARGE": "La solicitud es demasiado grande",
  "errors.INVALID_JSON": "El JSON no es válido",
  "errors.INTERNAL_ERROR": "Error interno del servidor",
  "errors.AUTH_REQUIRED": "Inicia sesión con ChatGPT",
  "errors.CSRF_ORIGIN_REJECTED":
    "Se ha rechazado el origen de la solicitud (CSRF)",
  "errors.DRAWING_NOT_FOUND": "No se ha encontrado el dibujo",
  "errors.INVALID_COLLECTION": "La colección no es válida",
  "errors.COLLECTION_NOT_FOUND": "No se ha encontrado la colección",
  "errors.SCENE_UNAVAILABLE": "El archivo de la escena no está disponible",
  "errors.INVALID_FILES": "Los archivos no son válidos",
  "errors.INVALID_FILE_ID": "El identificador del archivo no es válido",
  "errors.INVALID_FILE": "El archivo no es válido",
  "errors.INVALID_IMAGE": "La imagen no es válida",
  "errors.IMAGE_TOO_LARGE": "La imagen es demasiado grande",
  "errors.UNTRUSTED_IMAGE_REFERENCE":
    "La referencia de la imagen no es de confianza",
  "errors.IMAGE_MISSING": "Falta la imagen",
  "errors.INVALID_ELEMENTS": "Los elementos no son válidos",
  "errors.INVALID_APP_STATE": "El estado de la aplicación no es válido",
  "errors.VERSION_CONFLICT":
    "Este dibujo ha cambiado. Vuelve a cargarlo e inténtalo de nuevo.",
  "errors.INVALID_SCENE_CHANGES": "Los cambios de la escena no son válidos",
  "errors.DELTA_MISMATCH":
    "Estos cambios no coinciden con el dibujo guardado. Vuelve a cargarlo e inténtalo de nuevo.",
  "errors.AUTH_MANAGED_BY_SITES": "ChatGPT Sites gestiona la autenticación",
  "errors.METHOD_NOT_ALLOWED": "Método no permitido",
  "errors.INVALID_LIBRARY": "La biblioteca no es válida",
  "errors.SITE_PRIVATE":
    "Este Site personal es privado; cambia quién puede acceder en los ajustes de acceso de Sites",
  "errors.FILE_NOT_FOUND": "No se ha encontrado el archivo",
  "errors.BACKUP_IMAGE_MISSING": "Falta una imagen de la copia de seguridad",
  "errors.ARCHIVE_REQUIRED": "Debes seleccionar un archivo comprimido",
  "errors.ARCHIVE_UPLOAD_TOO_LARGE":
    "El archivo supera el tamaño máximo de 20 MB",
  "errors.INVALID_ARCHIVE": "El archivo comprimido no es válido",
  "errors.ARCHIVE_TOO_MANY_ENTRIES":
    "El archivo comprimido contiene demasiadas entradas",
  "errors.UNSAFE_ARCHIVE_PATH":
    "El archivo comprimido contiene una ruta no segura",
  "errors.ARCHIVE_EXPANDED_TOO_LARGE":
    "El archivo supera los 40 MB al descomprimirlo",
  "errors.MANIFEST_MISSING": "Falta el manifiesto",
  "errors.INVALID_MANIFEST": "El manifiesto no es válido",
  "errors.ARCHIVE_CONTENT_TOO_LARGE":
    "El contenido del archivo comprimido es demasiado grande",
  "errors.DUPLICATE_MANIFEST_IDS":
    "Hay identificadores duplicados en el manifiesto",
  "errors.UNSAFE_DRAWING_PATH": "La ruta del dibujo no es segura",
  "errors.DRAWING_MISSING_FROM_ARCHIVE":
    "Falta un dibujo en el archivo comprimido",
  "errors.DRAWING_TOO_LARGE": "El dibujo es demasiado grande",
  "errors.INVALID_DRAWING_JSON": "El JSON del dibujo no es válido",
  "errors.INVALID_DRAWING": "El dibujo no es válido",
  "errors.INVALID_SESSION": "La sesión no es válida",
  "errors.INVALID_EVENT": "El evento no es válido",
  "errors.EVENT_TOO_LARGE": "El evento es demasiado grande",
  "errors.INVALID_IMAGE_TYPE": "El tipo de imagen no es válido",
  "errors.SNAPSHOT_NOT_FOUND": "No se ha encontrado la versión guardada",
  "errors.IMAGE_UNAVAILABLE": "La imagen no está disponible",
  "errors.FEATURE_UNAVAILABLE":
    "Esta función no está disponible en este Site personal privado",
  "errors.ENDPOINT_NOT_FOUND": "No se ha encontrado la ruta de la API",
  "errors.INVALID_GZIP": "El cuerpo gzip no es válido",
  "errors.UNSUPPORTED_CONTENT_ENCODING":
    "La codificación del contenido no es compatible",
  "errors.INVALID_PREFERENCES": "Las preferencias no son válidas",
  "errors.DRAWING_NOT_TRASHED": "El dibujo ya no está en la papelera",
};
