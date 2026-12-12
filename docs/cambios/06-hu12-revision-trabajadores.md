# HU-12: Revisión de trabajadores

## 1. Descripción

La HU-12 implementa el proceso de revisión administrativa de los perfiles de trabajadores antes de que puedan publicarse en la plataforma ArreglaloYa.

El administrador puede consultar los perfiles enviados a revisión, visualizar su información y documentación, y registrar una decisión de aprobación o rechazo. La revisión permite comprobar que la información del perfil esté disponible y completa; no constituye una certificación profesional del trabajador.

Esta funcionalidad se relaciona con la HU-18, ya que el trabajador completa su perfil y lo envía para que la administración pueda revisarlo.

## 2. Cambios en la base de datos

Para registrar cuándo un trabajador envía su perfil a revisión, se incorporó la columna `submitted_at` en la tabla `public.worker_profiles`.

### 2.1. Migración creada

Archivo:

`supabase/migrations/202611200001_add_worker_submitted_at.sql`

Contenido:

```sql
ALTER TABLE public.worker_profiles
ADD COLUMN submitted_at timestamptz;
```

La columna permite almacenar la fecha y hora en que el trabajador envía su perfil a revisión.

Se utiliza para diferenciar los perfiles que ya fueron enviados de aquellos que todavía se encuentran en proceso de completar su información.

### 2.2. Uso de submitted_at

- Cuando el trabajador envía su perfil a revisión, se registra la fecha y hora del envío.
- La consulta administrativa considera los perfiles pendientes que ya fueron enviados.
- Cuando un perfil rechazado vuelve a enviarse, se registra una nueva fecha de envío.
- La fecha permite identificar el envío más reciente del perfil.

La columna admite valores nulos, por lo que los perfiles existentes no requieren tener una fecha de envío al momento de incorporar la migración.

### 2.3. Documentación de trabajadores

La revisión administrativa se integra con la tabla `public.worker_documents`, que almacena los documentos adjuntados por los trabajadores.

Esta tabla permite consultar:

- Identificador del trabajador (`worker_id`).
- Tipo de documento (`document_type`).
- Ruta del archivo en Supabase Storage (`storage_path`).
- Fecha de carga (`uploaded_at`).

Los archivos se almacenan en el bucket privado `worker-documents`.

## 3. Implementación del backend

La funcionalidad se desarrolló utilizando NestJS y se incorporó al módulo de administración.

### 3.1. Estructura implementada

Dentro de `apps/api/src/modules/admin/` se trabajó con los siguientes archivos:

- `admin.module.ts`: registra el módulo y sus dependencias.
- `admin.controller.ts`: define las rutas para consultar y revisar trabajadores.
- `admin.service.ts`: contiene la lógica de consulta, validación y actualización de los perfiles.
- `dto/review-worker.dto.ts`: valida los datos recibidos al registrar una decisión de revisión.

El módulo de administración se registró en `AppModule`.

### 3.2. Consulta de trabajadores pendientes

Se implementó el método `getPendingWorkers()` en `AdminService`.

La consulta obtiene los perfiles cuyo estado es `pending` y que ya cuentan con una fecha de envío registrada.

Para presentar la información necesaria al administrador, se complementan los datos de `worker_profiles` con información relacionada de las siguientes tablas:

- `profiles`: nombre completo y teléfono.
- `worker_categories`: especialidades asociadas al trabajador.
- `categories`: nombres de las especialidades.
- `worker_zones`: zonas de atención asociadas.
- `service_zones`: nombres y ciudades de las zonas.
- `worker_availability`: días y horarios disponibles.
- `worker_documents`: documentos asociados al trabajador.

Los documentos se consultan mediante sus rutas de almacenamiento y se generan enlaces firmados temporales de Supabase Storage, con una vigencia de 600 segundos, para permitir su visualización sin hacer público el bucket.

La respuesta incluye los datos personales disponibles, descripción, especialidades, zonas de atención, disponibilidad, fecha de envío y documentación adjunta.

### 3.3. Revisión del perfil

Se implementó el método `reviewWorker()` para registrar la decisión administrativa.

Las decisiones permitidas son:

- `approved`: el perfil es aprobado.
- `rejected`: el perfil es rechazado.

Antes de actualizar el registro, el servicio verifica que el perfil exista y que todavía se encuentre pendiente de revisión.

Cuando la decisión es aprobar, el sistema comprueba que el trabajador tenga registrado un documento de identidad en `worker_documents`. Si no existe este documento, la aprobación es rechazada.

Al guardar la decisión, se actualizan los siguientes campos de `worker_profiles`:

| Campo | Descripción |
|---|---|
| `review_status` | Estado resultante de la revisión. |
| `reviewed_by` | Identificador del administrador que realizó la revisión. |
| `reviewed_at` | Fecha y hora de la revisión. |
| `review_notes` | Observaciones registradas por el administrador. |

Las observaciones son opcionales. Si no se proporcionan, se almacena un valor nulo.

También se incorporaron validaciones para evitar que un perfil que ya fue revisado vuelva a recibir una decisión sobre el mismo estado pendiente.

Si la solicitud ya fue procesada, el backend devuelve un conflicto `409 Conflict`.

### 3.4. Validación de la solicitud

El archivo `review-worker.dto.ts` valida los datos recibidos:

- La decisión debe ser `approved` o `rejected`.
- Las observaciones, si se proporcionan, deben ser texto.
- Las observaciones no pueden superar los 1000 caracteres.

## 4. Seguridad y permisos

Los endpoints administrativos están protegidos mediante:

- `SupabaseAuthGuard`: verifica la autenticación del usuario.
- `RolesGuard`: comprueba los permisos asociados al rol.
- `@Roles('admin', 'superadmin')`: limita el acceso a administradores y superadministradores.

De esta manera, los usuarios con rol de cliente o trabajador no pueden ejecutar las operaciones de revisión administrativa.

## 5. Endpoints implementados

### 5.1. Consultar trabajadores pendientes

**Método:** GET

**Ruta:**

```http
GET /admin/workers/pending
```

Permite obtener los perfiles enviados que todavía esperan una decisión administrativa.

La respuesta incluye los datos personales disponibles, descripción, especialidades, zonas de atención, disponibilidad, fecha de envío y documentos asociados.

### 5.2. Consultar cantidad de trabajadores pendientes

**Método:** GET

**Ruta:**

```http
GET /admin/workers/pending/count
```

Permite obtener la cantidad de perfiles que se encuentran pendientes de revisión y que ya fueron enviados por los trabajadores.

### 5.3. Registrar una decisión de revisión

**Método:** PATCH

**Ruta:**

```http
PATCH /admin/workers/:workerId/review
```

Permite aprobar o rechazar el perfil de un trabajador.

Ejemplo de solicitud:

```json
{
  "decision": "rejected",
  "notes": "Se deben completar algunos datos del perfil."
}
```

Para aprobar un perfil, el valor de `decision` debe ser `approved`. El campo `notes` es opcional.

## 6. Implementación del frontend

Se incorporó una sección administrativa para consultar y revisar los perfiles enviados por los trabajadores, utilizando Angular.

### 6.1. Archivos implementados

Dentro de `apps/web/src/app/features/admin/` se trabajó con la siguiente estructura:

- `models/admin.models.ts`: define las interfaces para los trabajadores, sus especialidades, zonas, disponibilidad y datos de revisión.
- `services/admin-api.service.ts`: contiene las peticiones HTTP para consultar trabajadores pendientes y registrar decisiones.
- `pages/workers/workers.ts`: controla la carga de trabajadores, apertura del formulario de revisión y envío de decisiones.
- `pages/workers/workers.html`: presenta la lista de trabajadores y el formulario de revisión.
- `pages/workers/workers.css`: define los estilos de la pantalla.

También se incorporó el panel principal de administración mediante los archivos de la sección `pages/dashboard/`.

### 6.2. Pantalla de revisión

La pantalla permite:

- Consultar la cantidad de perfiles pendientes.
- Visualizar los datos del trabajador.
- Consultar su descripción o experiencia.
- Identificar sus especialidades.
- Consultar sus zonas de atención.
- Revisar su disponibilidad horaria.
- Visualizar la fecha de envío.
- Consultar los documentos adjuntos.
- Acceder a los archivos mediante enlaces firmados.
- Actualizar la lista de solicitudes.

### 6.3. Formulario de revisión

Al seleccionar aprobar o rechazar, se abre un formulario que permite registrar observaciones de hasta 1000 caracteres.

Antes de enviar la decisión, el sistema muestra la acción que se va a realizar y el nombre del trabajador.

Durante el envío, los controles se deshabilitan para evitar solicitudes repetidas.

## 7. Flujo de estados

El proceso de revisión contempla los siguientes estados:

| Estado | Descripción |
|---|---|
| `pending` | El perfil fue enviado y espera una decisión administrativa. |
| `approved` | El administrador aprobó el perfil. |
| `rejected` | El administrador rechazó el perfil y registró, si corresponde, observaciones. |

Cuando un trabajador corrige su perfil rechazado y lo vuelve a enviar, el sistema restablece el estado a `pending`, registra una nueva fecha en `submitted_at` y limpia los datos de la revisión anterior.

Cuando el perfil es aprobado, el trabajador permanece con el estado `approved` y puede acceder a la información correspondiente a su cuenta según los permisos establecidos.

## 8. Pruebas realizadas

Se realizaron pruebas del funcionamiento del backend mediante Postman y se verificaron los cambios correspondientes en Supabase.

### 8.1. Consulta y permisos

1. Se intentó consultar los trabajadores pendientes utilizando un token de un usuario sin permisos administrativos. El sistema respondió `403 Forbidden`.
2. Se realizó la misma consulta utilizando un token de administrador. El sistema respondió `200 OK`.
3. Se comprobó que la respuesta incluye los datos del trabajador, especialidades, zonas, disponibilidad y documentos asociados.
4. Se verificó la generación de enlaces firmados para visualizar los documentos almacenados en el bucket privado.

### 8.2. Rechazo de trabajadores

1. Se seleccionó un trabajador con estado `pending`.
2. Se envió una solicitud PATCH con la decisión `rejected` y observaciones.
3. El backend respondió `200 OK` con el mensaje de rechazo correcto.
4. Se consultó `worker_profiles` en Supabase y se comprobó el cambio de estado a `rejected`, junto con los campos `reviewed_by`, `reviewed_at` y `review_notes`.

### 8.3. Aprobación de trabajadores

1. Se seleccionó un trabajador con estado `pending` que contaba con su documento de identidad.
2. Se envió una solicitud PATCH con la decisión `approved`.
3. El backend respondió `200 OK` con el mensaje de aprobación correcto.
4. Se consultó Supabase y se comprobó el cambio de estado a `approved`, junto con el registro del administrador, fecha y observaciones.
5. Se comprobó que el trabajador aprobado deja de aparecer en la lista de solicitudes pendientes.

### 8.4. Validación de solicitudes ya revisadas

1. Se intentó aprobar nuevamente un trabajador que anteriormente había sido rechazado.
2. El backend respondió `409 Conflict`, indicando que el trabajador ya no tenía una solicitud pendiente de revisión.
3. Se comprobó que el sistema conserva el estado y los datos de la revisión anterior.

### 8.5. Verificación en Supabase

Se realizaron consultas SQL sobre `public.worker_profiles` para comprobar los siguientes campos:

- `review_status`.
- `reviewed_by`.
- `reviewed_at`.
- `review_notes`.

También se verificó la información de los documentos registrados en `public.worker_documents` y la asociación de estos con sus respectivos trabajadores.

## 9. Consideraciones finales

La implementación de HU-12 incorpora el proceso de revisión administrativa de trabajadores, la protección de las operaciones mediante roles, la consulta de documentos privados, el registro de las decisiones y observaciones, y el seguimiento de los envíos mediante `submitted_at`.

La funcionalidad se integra con el proceso de registro y envío de perfiles de HU-18, permitiendo que los trabajadores cuyos perfiles fueron rechazados puedan corregirlos y enviarlos nuevamente para una revisión administrativa.
