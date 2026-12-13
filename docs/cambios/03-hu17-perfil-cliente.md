# HU-17: Gestión del perfil del cliente

## Objetivo

Permitir que los clientes consulten y actualicen su información personal y su zona de servicio desde la aplicación ArreglaloYa.

## Estado

Funcionalidad implementada. Se verificaron la consulta y actualización del perfil, las validaciones de datos, el control de acceso y la utilización de la zona del cliente al publicar nuevas solicitudes.

La restricción de acceso a la dirección privada se verificó para un trabajador no asignado. Queda pendiente comprobar el acceso permitido cuando exista un trabajador asignado a un servicio activo.

## Endpoints

Los endpoints se encuentran protegidos mediante autenticación y control de roles. Únicamente los usuarios con el rol `client` pueden acceder a las operaciones de gestión del perfil.

| Método | Endpoint | Descripción |
|---|---|---|
| GET | `/client/profile` | Consulta el perfil del cliente autenticado. |
| GET | `/client/zones` | Obtiene las zonas de servicio activas. |
| PATCH | `/client/profile` | Actualiza los datos del perfil del cliente. |

## Información del perfil

El cliente puede consultar y modificar los siguientes datos:

- Nombre completo (`fullName`).
- Número de celular (`phone`).
- Zona de servicio (`homeZoneId`).

El perfil también devuelve el identificador del usuario y su rol.

## Ejemplo de actualización

```json
{
  "fullName": "Juan Pérez",
  "phone": "70712345",
  "homeZoneId": "UUID_DE_ZONA"
}
```

## Reglas aplicadas

- El sistema obtiene el identificador del usuario desde la sesión autenticada.
- Solo se permite consultar o modificar perfiles correspondientes al rol `client`.
- No se permite actualizar el perfil si no se proporciona al menos un dato.
- El nombre debe ser un texto de entre 3 y 100 caracteres.
- El número de celular debe contener entre 7 y 15 dígitos.
- La zona seleccionada debe existir y encontrarse activa.
- El nombre y el celular no pueden contener únicamente espacios.
- Después de actualizar los datos, el sistema devuelve el perfil actualizado.
- La consulta de zonas devuelve únicamente aquellas cuyo campo `is_active` está establecido en `true`.

## Base de datos

La funcionalidad utiliza las tablas existentes de Supabase:

- `profiles`: almacena los datos personales del usuario, como nombre completo, celular y rol.
- `client_profiles`: almacena la relación del cliente con su zona de servicio mediante `home_zone_id`.
- `service_zones`: proporciona las zonas disponibles, incluyendo su identificador, nombre y ciudad.

No fue necesario crear una migración adicional para esta funcionalidad.

La verificación en la base de datos confirmó que los datos personales se almacenan en `profiles` y que la zona del cliente se relaciona mediante `client_profiles.home_zone_id`.

## Funcionamiento del frontend

La interfaz se encuentra en la ruta `/cliente/perfil` y está protegida mediante `authGuard` y `roleGuard`, con acceso exclusivo para usuarios con rol `client`.

El funcionamiento sigue estos pasos:

1. El cliente accede a la sección de su perfil.
2. El sistema consulta sus datos personales y su zona asignada.
3. También carga las zonas de servicio disponibles.
4. El cliente activa el modo de edición.
5. Puede modificar su nombre, celular y zona de servicio.
6. Puede guardar los cambios o cancelar la edición.
7. Al guardar, se envían los datos al backend mediante una solicitud `PATCH`.
8. Si la actualización es correcta, se muestran los datos actualizados y un mensaje de confirmación.

Al crear una nueva solicitud, la zona registrada en el perfil aparece seleccionada automáticamente. La zona de una solicitud ya publicada se conserva aunque posteriormente el cliente cambie la zona de su perfil.

## Seguridad y validaciones

- El backend utiliza `SupabaseAuthGuard` y `RolesGuard`.
- El decorador `@Roles('client')` restringe el acceso al rol correspondiente.
- El identificador del usuario se obtiene de `req.user.id`, evitando que el cliente indique otro identificador para modificar su perfil.
- Las solicitudes del frontend incluyen el token de acceso en la cabecera `Authorization`.
- Las validaciones se realizan tanto en el formulario como en el DTO del backend.
- La consulta de la dirección privada del cliente está restringida: un trabajador que no está asignado al servicio no puede acceder a ella.

## Verificación y pruebas realizadas

Las pruebas se realizaron desde la interfaz, mediante Postman y con consultas de verificación en Supabase.

### 1. Pruebas desde el frontend

| Prueba | Resultado |
|---|---|
| Consultar los datos del perfil. | Correcto. |
| Editar nombre, celular y zona. | Correcto. |
| Cancelar la edición y recuperar los datos anteriores. | Correcto. |
| Guardar cambios y conservarlos después de recargar la página. | Correcto. |
| Validar el número de celular desde el formulario. | Correcto. |
| Cambiar la zona del perfil y comprobar que aparece seleccionada al crear una nueva solicitud. | Correcto. |

### 2. Pruebas de API mediante Postman

| Método y endpoint | Escenario | Resultado obtenido |
|---|---|---|
| `GET /client/profile` | Solicitud con token de cliente. | `200 OK`; devuelve los datos del perfil. |
| `GET /client/zones` | Solicitud con token de cliente. | `200 OK`; devuelve las zonas activas. |
| `PATCH /client/profile` | Actualización con datos válidos. | `200 OK`; devuelve el perfil actualizado. |
| `PATCH /client/profile` | Nombre vacío. | `400 Bad Request`. |
| `PATCH /client/profile` | Celular con menos de 7 dígitos. | `400 Bad Request`. |
| `PATCH /client/profile` | Celular con letras. | `400 Bad Request`. |
| `PATCH /client/profile` | Celular con más de 15 dígitos. | `400 Bad Request`. |
| `PATCH /client/profile` | Identificador de zona inválido. | `400 Bad Request`. |
| `GET /client/profile` | Solicitud sin token. | `401 Unauthorized`. |
| `GET /client/profile` | Solicitud con token de trabajador. | `403 Forbidden`. |
| `GET /client/zones` | Solicitud sin token. | `401 Unauthorized`. |

Después de enviar datos inválidos, se volvió a consultar el perfil y se comprobó que los datos válidos previamente guardados permanecían sin cambios.

### 3. Verificación de la zona en las solicitudes

Se comprobó el comportamiento con dos solicitudes:

- Una solicitud publicada cuando el perfil tenía asignada la Zona Central conservó esa zona después de cambiar el perfil a Zona Norte.
- Una nueva solicitud creada con el perfil configurado en Zona Norte quedó registrada con el identificador correspondiente a Zona Norte en `repair_requests.zone_id`.

Esto confirma que las nuevas solicitudes utilizan la zona actual del perfil y que las solicitudes existentes conservan la zona con la que fueron publicadas.

### 4. Verificación de la dirección privada

- La consulta de la dirección privada del propio cliente respondió `200 OK`. En la prueba realizada, el valor de `exactAddress` era `null`, ya que no había una dirección exacta registrada.
- Al intentar consultar la dirección de ese cliente con el token de un trabajador no asignado, la API respondió `403 Forbidden` e indicó que la dirección solo está disponible para el trabajador asignado a un servicio activo.
- No se realizó una prueba positiva con un trabajador asignado a un servicio activo. Por tanto, queda pendiente verificar ese escenario específico.

## Resultado de las pruebas

Las pruebas realizadas confirman el funcionamiento de la consulta y actualización del perfil, las validaciones, el control de acceso y la asociación de la zona del cliente con las nuevas solicitudes.

La protección frente al acceso de trabajadores no asignados a la dirección privada también fue comprobada. Sin embargo, la condición de acceso permitido para un trabajador asignado a un servicio activo queda pendiente de una prueba específica.

## Archivos principales

**Backend**

- `apps/api/src/modules/profiles/client-profile.controller.ts`
- `apps/api/src/modules/profiles/client-profile.service.ts`
- `apps/api/src/modules/profiles/dto/update-client-profile.dto.ts`
- `apps/api/src/modules/profiles/profiles.module.ts`

**Frontend**

- `apps/web/src/app/features/profiles/client-profile.service.ts`
- `apps/web/src/app/features/profiles/pages/client-profile/client-profile.ts`
- `apps/web/src/app/features/profiles/pages/client-profile/client-profile.html`
- `apps/web/src/app/features/profiles/pages/client-profile/client-profile.css`
- `apps/web/src/app/app.routes.ts`