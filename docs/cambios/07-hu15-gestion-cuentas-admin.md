# HU-15: Gestión de cuentas de administradores

## Objetivo

Permitir que el superadministrador gestione las cuentas de los administradores de ArreglaloYa, mediante operaciones de creación, consulta, modificación, activación y desactivación.

La funcionalidad utiliza Supabase Auth para administrar las credenciales de acceso y NestJS para controlar las operaciones y validar los permisos correspondientes.

## Estado

Implementada y probada la funcionalidad de gestión de cuentas de administradores.

El módulo permite crear administradores, consultar sus datos, modificar su información, cambiar opcionalmente sus contraseñas y activar o desactivar sus cuentas.

El acceso a estas operaciones está restringido al rol `superadmin`.

## Funcionalidades implementadas

1. Crear cuentas de administradores.
2. Listar los administradores registrados.
3. Consultar los datos de un administrador específico.
4. Modificar nombre completo, correo electrónico y teléfono.
5. Cambiar la contraseña de forma opcional durante la edición.
6. Activar cuentas desactivadas.
7. Desactivar cuentas activas.
8. Consultar el estado de cada cuenta.
9. Buscar administradores por nombre o correo electrónico desde la interfaz.
10. Mostrar indicadores del total de administradores y de las cuentas activas e inactivas.
11. Impedir que el superadministrador desactive su propia cuenta.

## Endpoints

Los endpoints se encuentran disponibles bajo la ruta `/superadmin/admins`.

| Método | Endpoint | Descripción |
|---|---|---|
| POST | `/superadmin/admins` | Crea una nueva cuenta de administrador. |
| GET | `/superadmin/admins` | Obtiene el listado de administradores. |
| GET | `/superadmin/admins/:id` | Consulta los datos de un administrador específico. |
| PATCH | `/superadmin/admins/:id` | Modifica los datos de un administrador. |
| PATCH | `/superadmin/admins/:id/deactivate` | Desactiva una cuenta de administrador. |
| PATCH | `/superadmin/admins/:id/activate` | Reactiva una cuenta de administrador. |

Todos los endpoints requieren autenticación y autorización mediante el rol `superadmin`.

## Creación de administradores

El superadministrador puede registrar una nueva cuenta proporcionando los siguientes datos:

- Nombre completo (`fullName`).
- Correo electrónico (`email`).
- Contraseña (`password`).
- Número de teléfono (`phone`), opcional.

### Validaciones

- El nombre completo es obligatorio.
- El correo electrónico debe tener un formato válido.
- La contraseña debe tener un mínimo de 8 caracteres.
- El teléfono es opcional.

### Proceso de creación

1. El frontend envía los datos al endpoint de creación.
2. El backend crea inicialmente el usuario mediante Supabase Auth con los datos personales.
3. Se asignan los metadatos administrativos en `app_metadata`, incluyendo el rol `admin` y el origen de aprovisionamiento.
4. Se ejecuta la función `provision_admin` para convertir el perfil inicial de cliente en un perfil con rol `admin`.
5. El backend verifica que la cuenta haya quedado registrada correctamente.
6. Si ocurre un error durante el aprovisionamiento, el servicio intenta eliminar la cuenta parcialmente creada.

Las cuentas creadas mediante este procedimiento se registran con el rol `admin`, sin permitir que el usuario público se asigne ese rol mediante el registro normal.

## Consulta de administradores

El sistema permite obtener el listado de administradores registrados y consultar individualmente sus datos.

La información presentada incluye:

- Identificador de la cuenta.
- Nombre completo.
- Correo electrónico.
- Número de teléfono.
- Rol.
- Fecha de registro.
- Estado de la cuenta.

El estado se determina mediante la información de bloqueo de la cuenta en Supabase Auth.

La búsqueda por nombre o correo electrónico se realiza desde el frontend, filtrando los administradores que ya fueron obtenidos mediante el endpoint de listado.

## Modificación de administradores

El superadministrador puede modificar los siguientes datos:

- Nombre completo.
- Correo electrónico.
- Número de teléfono.
- Contraseña.

### Validaciones

- El nombre completo debe tener entre 2 y 100 caracteres y no puede estar vacío.
- El correo electrónico debe tener un formato válido y un máximo de 254 caracteres.
- La contraseña debe tener entre 12 y 72 caracteres.
- El teléfono debe contener entre 7 y 15 dígitos.
- La solicitud debe contener al menos un campo para actualizar.

La contraseña es opcional durante la edición. Si el campo permanece vacío, se conserva la contraseña actual. Si se proporciona una nueva, debe cumplir con las validaciones establecidas.

La actualización sincroniza los datos correspondientes entre Supabase Auth y la tabla `profiles`.

### Validación de solicitudes vacías

En el método `updateAdmin()` del archivo `apps/api/src/modules/superadmin/superadmin.service.ts` se incorporó una validación para comprobar que la solicitud contenga al menos un campo con un valor definido.

Cuando se recibe una solicitud PATCH con el cuerpo vacío (`{}`) o sin valores definidos, el backend responde con `400 Bad Request` y el mensaje:

`Debe proporcionar al menos un campo para actualizar.`

De esta manera, se evita responder exitosamente cuando no se proporciona información para realizar una modificación.

Cuando la solicitud contiene datos válidos, el proceso de actualización continúa normalmente.

## Activación y desactivación de cuentas

El sistema permite controlar el acceso de los administradores mediante dos operaciones:

- **Desactivar:** aplica un bloqueo a la cuenta mediante Supabase Auth.
- **Activar:** elimina el bloqueo y permite nuevamente el acceso.

El frontend muestra el estado de cada cuenta y actualiza los indicadores de administradores activos e inactivos.

Además, el backend impide que el superadministrador desactive su propia cuenta mediante esta operación.

La validación del estado de bloqueo también se contempla durante el inicio de sesión. El servicio de autenticación consulta el estado de la cuenta y rechaza el acceso cuando permanece desactivada.

## Seguridad y control de acceso

La funcionalidad incorpora controles tanto en el backend como en el frontend.

### Backend

- `SupabaseAuthGuard`: verifica la autenticación del usuario mediante el token de acceso.
- `RolesGuard`: comprueba los permisos del usuario según su rol.
- `@Roles('superadmin')`: restringe los endpoints de gestión exclusivamente al superadministrador.
- Las operaciones administrativas utilizan las funciones de Supabase Auth desde el backend.
- La función `provision_admin` verifica los metadatos de autorización antes de convertir un perfil en administrador.
- Las funciones de aprovisionamiento y bootstrap tienen su ejecución restringida a `service_role`.
- Se impide que el superadministrador desactive su propia cuenta.
- El método `updateAdmin()` rechaza las solicitudes de actualización que no contienen campos para modificar.

### Frontend

- `authGuard`: impide el acceso a usuarios no autenticados.
- `roleGuard`: comprueba que el usuario tenga el rol requerido.
- La ruta `/superadmin` está protegida para el rol `superadmin`.
- El servicio `SuperadminApiService` envía el token de acceso en las solicitudes al backend.
- El componente de gestión permite crear, consultar, editar, activar y desactivar cuentas.
- La interfaz incorpora búsqueda por nombre o correo electrónico, indicadores de estado y formularios con validaciones.

## Base de datos y Supabase

La funcionalidad utiliza principalmente los siguientes recursos:

- `auth.users`: almacena las cuentas de autenticación.
- `profiles`: almacena los datos generales y el rol de cada usuario.
- `client_profiles`: almacena el perfil específico inicial del cliente.
- `app_role`: enum que contempla los roles `client`, `worker`, `admin` y `superadmin`.

La creación de administradores utiliza un procedimiento específico para evitar que el registro público pueda asignar directamente el rol `admin`.

### Migraciones relacionadas

- `supabase/migrations/202611220001_allow_admin_provisioning.sql`: habilita el procedimiento controlado de creación de cuentas administrativas y establece las restricciones correspondientes.
- `supabase/migrations/202611220002_bootstrap_superadmin.sql`: incorpora el procedimiento inicial de creación del superadministrador.
- `supabase/migrations/202611220003_secure_superadmin_bootstrap.sql`: refuerza la seguridad del procedimiento de bootstrap.
- `supabase/migrations/202611220004_provision_admin.sql`: incorpora la función encargada de provisionar el perfil de un administrador.

Estas migraciones contienen las funciones y restricciones necesarias para el aprovisionamiento controlado de las cuentas administrativas.

## Inicialización del superadministrador

Se incorporó el script:

`apps/api/scripts/create-superadmin.mjs`

Este script permite realizar la inicialización de la cuenta del superadministrador mediante Supabase Auth y el procedimiento de bootstrap.

La inicialización contempla la creación de la cuenta, la asignación de los metadatos correspondientes y la verificación del rol en el perfil.

## Pruebas realizadas

Se realizaron pruebas funcionales de los endpoints mediante Postman y comprobaciones de la interfaz desde el navegador.

### Pruebas de acceso y autorización

| N.º | Prueba | Resultado |
|---|---|---|
| 1 | Acceder al listado sin token | Correcto (401). |
| 2 | Acceder con un usuario de rol `admin` | Correctamente denegado (403). |
| 3 | Acceder con un usuario de rol `superadmin` | Correcto (200). |

### Pruebas de creación y consulta

| N.º | Prueba | Resultado |
|---|---|---|
| 4 | Crear administrador con correo inválido y contraseña corta | Correctamente rechazado (400). |
| 5 | Crear administrador con datos válidos | Correcto (201). |
| 6 | Consultar administrador por ID | Correcto (200). |
| 7 | Intentar crear una cuenta con un correo ya registrado | Correctamente rechazado (409). |
| 8 | Consultar un administrador inexistente | Correctamente rechazado (404). |
| 9 | Consultar utilizando un UUID inválido | Correctamente rechazado (400). |

### Pruebas de modificación

| N.º | Prueba | Resultado |
|---|---|---|
| 10 | Actualizar nombre y teléfono | Correcto (200). |
| 11 | Actualizar con nombre, correo, contraseña y teléfono inválidos | Correctamente rechazado (400). |
| 12 | Actualizar nombre y teléfono sin modificar la contraseña | Correcto (200). |
| 13 | Enviar una solicitud PATCH con el cuerpo vacío (`{}`) | Correctamente rechazado (400). |
| 14 | Actualizar nombre y teléfono después de incorporar la validación | Correcto (200). |

### Pruebas de activación y desactivación

| N.º | Prueba | Resultado |
|---|---|---|
| 15 | Desactivar una cuenta de administrador | Correcto (200). |
| 16 | Consultar la cuenta después de desactivarla | Correcto; `isActive: false`. |
| 17 | Intentar desactivar la propia cuenta del superadministrador | Correctamente rechazado (403). |
| 18 | Reactivar una cuenta de administrador | Correcto (200). |
| 19 | Consultar la cuenta después de reactivarla | Correcto; `isActive: true`. |

También se verificó el funcionamiento del inicio de sesión y el control del estado de las cuentas desactivadas mediante la integración con el módulo de autenticación.

### Verificación técnica

Se realizaron comprobaciones de compilación y pruebas automatizadas del proyecto:

- Compilación del backend.
- Compilación del frontend.
- Ejecución de las pruebas automatizadas del backend.
- Ejecución de las pruebas automatizadas del frontend.

## Archivos principales

**Backend**

- `apps/api/src/modules/superadmin/superadmin.controller.ts`
- `apps/api/src/modules/superadmin/superadmin.service.ts`
- `apps/api/src/modules/superadmin/superadmin.module.ts`
- `apps/api/src/modules/superadmin/dto/`
- `apps/api/src/modules/auth/auth.service.ts`
- `apps/api/src/modules/auth/guards/supabase-auth.guard.ts`
- `apps/api/src/app.module.ts`
- `apps/api/scripts/create-superadmin.mjs`

**Frontend**

- `apps/web/src/app/features/superadmin/superadmin-api.service.ts`
- `apps/web/src/app/features/superadmin/pages/admin-management/admin-management.ts`
- `apps/web/src/app/features/superadmin/pages/admin-management/admin-management.html`
- `apps/web/src/app/features/superadmin/pages/admin-management/admin-management.css`
- `apps/web/src/app/features/auth/pages/login/login.ts`
- `apps/web/src/app/core/auth.service.ts`
- `apps/web/src/app/app.routes.ts`

**Base de datos**

- `supabase/migrations/202611220001_allow_admin_provisioning.sql`
- `supabase/migrations/202611220002_bootstrap_superadmin.sql`
- `supabase/migrations/202611220003_secure_superadmin_bootstrap.sql`
- `supabase/migrations/202611220004_provision_admin.sql`

## Resultado

La HU-15 permite al superadministrador administrar las cuentas de los administradores desde una interfaz centralizada, manteniendo la separación de permisos entre administradores y superadministradores.

Las operaciones principales de creación, consulta, modificación, activación y desactivación fueron verificadas mediante pruebas funcionales, incluyendo las validaciones de datos y las restricciones de acceso correspondientes. También se comprobó que las solicitudes de actualización vacías sean rechazadas correctamente, mientras que las actualizaciones válidas continúen funcionando.
