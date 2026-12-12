# HU-18: Perfil del trabajador

## Objetivo

Permitir que los trabajadores completen y actualicen la información de su perfil, registrando su descripción, categorías de servicio, zonas de atención y disponibilidad horaria. Una vez completada la información obligatoria, podrán enviar su perfil para revisión.

## Estado

Implementada la funcionalidad de edición y envío del perfil del trabajador para revisión, incluyendo la carga y gestión de documentos personales.

## Endpoints

Los endpoints se encuentran protegidos mediante autenticación y están disponibles únicamente para usuarios con el rol `worker`.

| Método | Endpoint | Descripción |
|---|---|---|
| GET | `/workers/me` | Obtiene el perfil del trabajador autenticado. |
| PUT | `/workers/me` | Actualiza la información del perfil. |
| POST | `/workers/me/submit` | Envía el perfil para revisión. |
| POST | `/workers/me/documents/:documentType` | Permite cargar o reemplazar documentos del trabajador. |

## Información del perfil

El trabajador puede registrar y actualizar:

- Descripción o experiencia (`bio`).
- Categorías de servicios que ofrece.
- Zonas en las que brinda atención.
- Días y horarios de disponibilidad.

## Documentación del trabajador

El perfil permite adjuntar los siguientes documentos:

- **Documento de identidad:** obligatorio para enviar el perfil a revisión.
- **Certificado de antecedentes:** documento opcional.

### Reglas de carga

- Se permiten archivos en formato PDF, JPG, JPEG, PNG y WebP.
- El tamaño máximo permitido por archivo es de 10 MB.
- Los documentos se almacenan en el bucket privado `worker-documents` de Supabase Storage.
- Los metadatos de cada documento se registran en la tabla `worker_documents`.
- Cada documento se asocia al identificador del trabajador y a su tipo correspondiente.
- Los documentos pueden reemplazarse mientras el perfil no haya sido aprobado.
- Una vez aprobado el perfil, el sistema bloquea los cambios en la documentación.

## Ejemplo de actualización

```json
{
  "bio": "Tengo experiencia en mantenimiento y reparación de instalaciones.",
  "categoryIds": [
    "UUID_DE_CATEGORIA"
  ],
  "zoneIds": [
    "UUID_DE_ZONA"
  ],
  "availability": [
    {
      "weekday": 1,
      "startsAt": "08:00",
      "endsAt": "17:00"
    }
  ]
}
```

## Reglas aplicadas

- La información se obtiene y actualiza utilizando el identificador del trabajador autenticado.
- Las categorías y zonas registradas deben existir y encontrarse activas.
- Los horarios deben tener un formato válido y la hora de finalización debe ser posterior a la hora de inicio.
- Para enviar el perfil a revisión, se requiere una descripción, al menos una categoría, una zona de atención, un horario de disponibilidad y el documento de identidad.
- El certificado de antecedentes es opcional.
- Al enviar el perfil, su estado cambia a `pending`.
- Durante el envío se limpian los datos anteriores de revisión (`reviewed_by`, `reviewed_at` y `review_notes`).
- Los trabajadores con perfil aprobado pueden actualizar la información de su perfil, conservando el estado `approved`.
- Los trabajadores con perfil aprobado no pueden modificar ni reemplazar sus documentos.

## Base de datos

La funcionalidad utiliza las siguientes tablas de Supabase:

- `worker_profiles`: almacena la descripción y el estado de revisión del trabajador.
- `worker_categories`: relaciona al trabajador con las categorías de servicio.
- `worker_zones`: relaciona al trabajador con sus zonas de atención.
- `worker_availability`: almacena sus días y horarios disponibles.
- `categories` y `service_zones`: proporcionan los datos de las categorías y zonas disponibles.
- `worker_documents`: almacena los metadatos de los documentos cargados, incluyendo el identificador del trabajador, tipo de documento, ruta de almacenamiento y fecha de carga.

Los archivos se almacenan en Supabase Storage, dentro del bucket privado `worker-documents`, configurado con un límite de 10 MB y los tipos MIME permitidos.

### Migraciones relacionadas

- `202611200001_add_worker_submitted_at.sql`: incorpora la columna `submitted_at` en `worker_profiles` para registrar la fecha y hora de envío del perfil a revisión.
- `202611250002_worker_documents.sql`: crea la tabla `worker_documents`, configura sus restricciones y habilita el bucket privado `worker-documents` en Supabase Storage.

## Flujo de funcionamiento

1. El trabajador inicia sesión y accede a la opción de completar su perfil.
2. El sistema carga la información registrada del trabajador.
3. El trabajador completa o modifica su descripción, categorías, zonas y horarios.
4. Puede guardar los cambios realizados.
5. Adjunta su documento de identidad y, opcionalmente, su certificado de antecedentes.
6. El sistema valida el formato y tamaño de los archivos y registra su información en la base de datos.
7. Cuando cumple los requisitos obligatorios, puede enviar su perfil para revisión.
8. El sistema cambia el estado del perfil a `pending` y registra la fecha de envío en `submitted_at`.
9. Una vez aprobado, el trabajador conserva el acceso a la edición de la información de su perfil, pero la documentación queda protegida contra modificaciones.

## Verificación realizada

Se realizaron pruebas del funcionamiento mediante Postman y consultas directas en Supabase.

| Prueba | Resultado |
|---|---|
| Actualización de información del perfil | Correcta |
| Conservación del estado `approved` al modificar información del perfil aprobado | Correcta |
| Carga del documento de identidad | Correcta |
| Carga del certificado de antecedentes opcional | Correcta |
| Carga de un archivo TXT | Rechazada con `400 Bad Request` |
| Carga de un archivo superior a 10 MB | Rechazada con `413 Payload Too Large` |
| Reemplazo de documentación con perfil aprobado | Bloqueado con `409 Conflict` |
| Registro de los documentos en `worker_documents` | Correcto |
| Almacenamiento de archivos en Supabase Storage | Correcto |
| Envío del perfil a revisión | Correcto |
| Registro de `submitted_at` | Correcto |

También se comprobó mediante consultas SQL que los documentos quedan asociados al identificador del trabajador y que se registran los tipos `identity_card` y `criminal_record`.

## Archivos principales

**Backend**

- `apps/api/src/modules/workers/dto/update-worker-profile.dto.ts`
- `apps/api/src/modules/workers/workers.service.ts`
- `apps/api/src/modules/workers/workers.controller.ts`
- `apps/api/src/modules/workers/workers.module.ts`
- `apps/api/src/app.module.ts`

**Frontend**

- `apps/web/src/app/features/worker/pages/profile/`
- `apps/web/src/app/features/worker/pages/worker-api.service.ts`
- `apps/web/src/app/features/worker/pages/pending/`
- `apps/web/src/app/features/worker/pages/rejected/`
- `apps/web/src/app/app.routes.ts`
- `apps/web/src/app/core/auth.service.ts`

**Base de datos**

- `supabase/migrations/202611200001_add_worker_submitted_at.sql`
- `supabase/migrations/202611250002_worker_documents.sql`
