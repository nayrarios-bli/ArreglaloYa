# HU-16: Registro e inicio de sesión

## 1. Objetivo

Permitir que los visitantes se registren como clientes o trabajadores e inicien sesión en ArreglaloYa, para acceder a las funcionalidades correspondientes a su rol.

La autenticación se implementa mediante Supabase Auth, mientras que el backend desarrollado con NestJS administra las operaciones de registro, inicio de sesión y validación de usuarios.

## 2. Estado

Implementada y probada la funcionalidad de registro e inicio de sesión, incluyendo autenticación mediante Supabase, confirmación del correo electrónico, gestión de sesiones y protección de rutas según el rol y estado del usuario.

Se realizaron pruebas funcionales desde la interfaz de Angular y pruebas de API mediante Postman, verificando el registro de usuarios, autenticación, validaciones de datos y restricciones de acceso.

## 3. Endpoints

Los endpoints principales se encuentran disponibles bajo la ruta `/auth`.

| Método | Endpoint | Descripción |
|---|---|---|
| POST | `/auth/register` | Registra un nuevo cliente o trabajador. |
| POST | `/auth/login` | Verifica las credenciales e inicia sesión. |
| GET | `/auth/me` | Comprueba la validez del token del usuario autenticado. |

## 4. Registro de usuarios

El formulario permite que el visitante seleccione el tipo de cuenta que desea crear:

- Cliente (`client`).
- Trabajador (`worker`).

Los datos solicitados para el registro son:

- Nombre completo (`fullName`).
- Correo electrónico (`email`).
- Número de celular (`phone`).
- Tipo de cuenta (`role`).
- Contraseña (`password`).
- Confirmación de contraseña (validación realizada desde el formulario).

### 4.1. Ejemplo de registro

```json
{
  "fullName": "Juan Pérez",
  "email": "juan@email.com",
  "password": "Password123",
  "phone": "70712345",
  "role": "worker"
}
```

### 4.2. Validaciones del registro

El backend utiliza `class-validator` y `class-transformer` para validar los datos recibidos mediante `RegisterDto`.

Las validaciones implementadas son:

- El nombre completo debe ser un texto obligatorio.
- Se eliminan los espacios al inicio y al final del nombre mediante `trim()`.
- El nombre debe contener entre 3 y 100 caracteres.
- El correo electrónico debe tener un formato válido.
- La contraseña debe contener entre 8 y 72 caracteres.
- El número de celular es obligatorio.
- El celular debe contener exclusivamente entre 7 y 15 dígitos.
- El rol debe corresponder a `client` o `worker`.

Adicionalmente, el formulario comprueba que la contraseña y su confirmación coincidan antes de enviar la solicitud.

### 4.3. Normalización y validación del nombre

Se incorporó una transformación del nombre completo para eliminar espacios innecesarios al inicio y al final del texto.

La implementación utiliza:

```typescript
@Transform(({ value }) =>
  typeof value === 'string' ? value.trim() : value,
)
@IsString()
@IsNotEmpty()
@Length(3, 100)
fullName: string;
```

De esta manera, se aceptan nombres compuestos y apellidos separados por espacios, sin eliminar los espacios internos.

También se comprueba que el nombre no esté vacío y que cumpla con la longitud establecida.

### 4.4. Registro de clientes y trabajadores

El registro permite crear cuentas de ambos tipos, diferenciando el acceso y las funcionalidades disponibles según el rol.

Cuando se registra un trabajador, su perfil debe pasar por el proceso de revisión administrativa antes de poder utilizar el espacio de trabajo correspondiente.

El registro de una cuenta no implica que el trabajador quede aprobado automáticamente.

## 5. Inicio de sesión

El usuario inicia sesión proporcionando su correo electrónico y contraseña.

El backend utiliza Supabase Auth mediante `signInWithPassword` para verificar las credenciales.

Cuando la autenticación es correcta, se consulta el perfil correspondiente en la base de datos y se obtiene la información necesaria para establecer la sesión:

- Identificador del usuario.
- Correo electrónico.
- Nombre completo.
- Número de celular.
- Rol.
- Estado de revisión, cuando corresponde a un trabajador.
- Token de acceso.
- Token de actualización.
- Fecha de expiración de la sesión.

El sistema también comprueba que la cuenta no se encuentre desactivada.

Si las credenciales son incorrectas o el correo todavía no fue confirmado, el inicio de sesión es rechazado.

Las solicitudes con datos incompletos o inválidos son rechazadas mediante las validaciones del DTO de inicio de sesión.

## 6. Confirmación del correo electrónico

El registro utiliza la confirmación de correo electrónico de Supabase Auth.

El proceso funciona de la siguiente manera:

1. El usuario completa el formulario de registro.
2. El frontend envía los datos al backend.
3. El backend solicita a Supabase Auth la creación de la cuenta.
4. Supabase procesa el registro y envía el correo de confirmación cuando corresponde.
5. El usuario abre el correo recibido y confirma su dirección mediante el enlace.
6. Una vez confirmada la cuenta, puede iniciar sesión.

Cuando Supabase requiere confirmación, el backend informa que el usuario debe revisar su correo electrónico antes de iniciar sesión.

El registro y la confirmación del correo son procesos separados de la aprobación administrativa del trabajador.

## 7. Creación automática de perfiles

La creación de los perfiles se realiza automáticamente mediante un trigger de Supabase asociado al registro de usuarios.

Cuando se registra un usuario:

1. Supabase Auth crea la cuenta en `auth.users`.
2. El trigger obtiene los datos enviados durante el registro.
3. Se crea el registro correspondiente en `profiles`.
4. Si el usuario es cliente, se crea su registro en `client_profiles`.
5. Si el usuario es trabajador, se crea su registro en `worker_profiles`.

Esto permite mantener la información general del usuario y los datos específicos correspondientes a cada tipo de cuenta.

## 8. Gestión de sesiones

El frontend utiliza `AuthService` para administrar la sesión del usuario.

Entre las operaciones principales se encuentran:

- `register()`: envía los datos de registro al backend.
- `login()`: envía las credenciales.
- `saveSession()`: almacena la sesión recibida.
- `getSession()`: obtiene la sesión actual.
- `getUser()`: obtiene los datos del usuario autenticado.
- `getAccessToken()`: obtiene el token de acceso.
- `isAuthenticated()`: comprueba si existe un token de acceso.
- `logout()`: elimina la sesión almacenada en el navegador.

La sesión se almacena en `sessionStorage`, utilizando la clave `arreglaloYaSession`.

Al cerrar sesión, el sistema elimina la información almacenada y actualiza el estado de autenticación del frontend.

Cuando el backend rechaza un token expirado o inválido, el usuario debe volver a autenticarse.

Durante las pruebas se comprobó que la sesión permanece disponible después de recargar la página mientras continúa siendo válida. También se observó que, después de un periodo prolongado, puede expirar y requerir un nuevo inicio de sesión.

## 9. Seguridad y control de acceso

La implementación incorpora mecanismos para proteger los recursos de la aplicación.

### 9.1. Backend

- `SupabaseAuthGuard`: verifica el token Bearer mediante Supabase y obtiene la identidad del usuario.
- `RolesGuard`: consulta el rol del usuario en `profiles` y comprueba que tenga los permisos requeridos.
- `WorkerStatusGuard`: controla el acceso de los trabajadores según su estado de revisión.
- `Roles`: decorador utilizado para establecer los roles autorizados en los endpoints.

### 9.2. Frontend

- `authGuard`: restringe el acceso a usuarios no autenticados y permite conservar la ruta solicitada mediante `returnUrl`.
- `roleGuard`: verifica que el usuario tenga el rol requerido.
- `workerStatusGuard`: controla el acceso de los trabajadores según su estado.

La autorización también se verifica en el backend, por lo que las restricciones no dependen únicamente de la navegación del frontend.

## 10. Redirección según el rol y estado

Después de iniciar sesión, el frontend determina la navegación según el tipo de usuario y su estado.

| Usuario | Condición | Ruta |
|---|---|---|
| Cliente | Sesión iniciada | `/cliente` |
| Trabajador | Estado pendiente | `/trabajador/pendiente` |
| Trabajador | Estado aprobado | `/trabajador` |
| Trabajador | Estado rechazado | `/trabajador/rechazado` |

De esta manera, los trabajadores no pueden acceder al panel principal mientras su perfil se encuentre pendiente de revisión.

La aprobación de los trabajadores es gestionada por los administradores mediante el módulo correspondiente.

## 11. Base de datos

La funcionalidad utiliza Supabase Auth y las siguientes tablas:

- `auth.users`: almacena las cuentas administradas por Supabase Auth.
- `profiles`: almacena los datos generales del usuario y su rol.
- `client_profiles`: almacena la información específica del perfil del cliente.
- `worker_profiles`: almacena la información específica del perfil del trabajador y su estado de revisión.

Las migraciones habilitan RLS y restringen el acceso directo desde las claves `anon` y `authenticated`.

El backend de NestJS utiliza `SUPABASE_SECRET_KEY` para las operaciones administrativas que lo requieren. Esta clave tiene privilegios elevados y omite las políticas RLS; por ello, los endpoints protegidos deben validar el token y los permisos mediante los guards correspondientes.

RLS no reemplaza los controles de autenticación y autorización del backend.

## 12. Migraciones relacionadas

- `supabase/migrations/202611140001_create_auth_profile_trigger.sql`: crea la función y el trigger encargado de generar automáticamente los perfiles después del registro.
- `supabase/migrations/202611140002_create_auth_rls_policies.sql`: habilita RLS, establece permisos y define políticas de acceso para las tablas de perfiles.

## 13. Pruebas realizadas

Se realizaron pruebas funcionales desde la interfaz de Angular y pruebas de API mediante Postman, verificando el funcionamiento del registro, inicio de sesión, gestión de sesiones y restricciones de acceso.

### 13.1. Pruebas mediante Postman

Las pruebas se realizaron utilizando el backend local en `http://localhost:3000`.

| N.º | Método | Endpoint | Caso probado | Resultado |
|---|---|---|---|---|
| 1 | POST | `/auth/register` | Registro exitoso de un trabajador. | Correcto |
| 2 | POST | `/auth/login` | Inicio de sesión con contraseña incorrecta. | 401 Unauthorized |
| 3 | POST | `/auth/login` | Inicio de sesión con correo inexistente. | 401 Unauthorized |
| 4 | POST | `/auth/login` | Envío de correo y contraseña vacíos. | 400 Bad Request |
| 5 | GET | `/auth/me` | Consulta con token válido. | 200 OK |
| 6 | GET | `/auth/me` | Consulta sin token. | 401 Unauthorized |
| 7 | GET | `/workers/me` | Consulta sin token. | 401 Unauthorized |
| 8 | GET | `/workers/me` | Consulta con token válido de trabajador aprobado. | 200 OK |
| 9 | GET | `/workers/me` | Acceso utilizando un token de cliente. | 403 Forbidden |
| 10 | GET | `/admin/workers/pending` | Acceso utilizando un token de trabajador. | 403 Forbidden |
| 11 | GET | `/auth/me` | Consulta con token inválido. | 401 Unauthorized |

### 13.2. Pruebas desde la interfaz

Se realizaron pruebas utilizando el formulario de registro, el inicio de sesión y los espacios correspondientes a los diferentes tipos de usuario.

| N.º | Prueba | Resultado |
|---|---|---|
| 1 | Registro de una cuenta de trabajador desde el formulario. | Correcto |
| 2 | Recepción del correo de confirmación. | Correcto |
| 3 | Confirmación del correo mediante el enlace recibido. | Correcto |
| 4 | Inicio de sesión después de confirmar el correo. | Correcto |
| 5 | Acceso del trabajador al flujo de invitación y aceptación correspondiente. | Correcto |
| 6 | Acceso al espacio de trabajo después de completar el proceso de aprobación. | Correcto |
| 7 | Persistencia de sesión después de actualizar la página. | Correcto mientras la sesión permanece válida |
| 8 | Expiración de sesión después de un periodo prolongado. | Comportamiento observado |
| 9 | Cierre de sesión desde la interfaz. | Correcto |
| 10 | Intento de regresar al panel privado mediante el botón Atrás después de cerrar sesión. | Acceso restringido |

También se verificó el flujo de revisión y aprobación de trabajadores mediante las cuentas administrativas, comprobando que un trabajador aprobado puede ingresar a su espacio de trabajo.

### 13.3. Resultados de las pruebas

Las pruebas permitieron comprobar que:

- El sistema permite registrar clientes y trabajadores.
- Los datos del registro son validados antes de crear la cuenta.
- El sistema rechaza credenciales incorrectas.
- No permite iniciar sesión con una cuenta inexistente.
- La confirmación del correo es necesaria cuando está habilitada en Supabase.
- Los tokens válidos permiten identificar al usuario autenticado.
- Las rutas protegidas rechazan solicitudes sin token.
- Los tokens inválidos o expirados no permiten acceder a los recursos protegidos.
- Los clientes no pueden acceder a las rutas exclusivas de trabajadores.
- Los trabajadores no pueden acceder a las rutas exclusivas de administradores.
- Los trabajadores deben completar el proceso de revisión y aprobación para ingresar al espacio de trabajo aprobado.
- El cierre de sesión elimina la sesión almacenada en el navegador.
- La navegación mediante el botón Atrás no permite recuperar el panel privado después de cerrar sesión.

### 13.4. Observación sobre el límite de envío de correos de Supabase

Durante las pruebas adicionales de registro se alcanzó el límite de envío de correos configurado en el proyecto Supabase, establecido en 2 correos por hora.

Esto provocó que algunos intentos posteriores de registro fueran rechazados con el mensaje `email rate limit exceeded`.

Es importante aclarar que el registro de trabajadores sí fue probado correctamente con anterioridad, incluyendo la confirmación del correo y el acceso posterior al espacio de trabajo.

La limitación observada corresponde al servicio de correo integrado utilizado en el entorno de pruebas, no a la capacidad de almacenamiento de la base de datos ni a una restricción en la cantidad de trabajadores que pueden registrarse.

Se deja pendiente la configuración de un proveedor SMTP propio para mejorar la capacidad de envío de correos antes de utilizar el sistema en producción.

## 14. Configuración

El backend utiliza variables de entorno para conectarse a Supabase:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `SUPABASE_PUBLISHABLE_KEY`

La configuración se carga mediante `ConfigModule` de NestJS.

Las credenciales administrativas deben permanecer únicamente en el backend y no deben exponerse en el frontend ni subirse al repositorio.

## 15. Archivos principales

### Backend

- `apps/api/src/modules/auth/auth.controller.ts`
- `apps/api/src/modules/auth/auth.service.ts`
- `apps/api/src/modules/auth/auth.module.ts`
- `apps/api/src/modules/auth/dto/register.dto.ts`
- `apps/api/src/modules/auth/dto/login.dto.ts`
- `apps/api/src/modules/auth/guards/supabase-auth.guard.ts`
- `apps/api/src/modules/auth/guards/roles.guard.ts`
- `apps/api/src/modules/auth/guards/worker-status.guard.ts`
- `apps/api/src/database/supabase.service.ts`
- `apps/api/src/database/supabase.module.ts`
- `apps/api/src/app.module.ts`

### Frontend

- `apps/web/src/app/features/auth/pages/register/register.ts`
- `apps/web/src/app/features/auth/pages/register/register.html`
- `apps/web/src/app/features/auth/pages/login/login.ts`
- `apps/web/src/app/features/auth/pages/login/login.html`
- `apps/web/src/app/core/auth.service.ts`
- `apps/web/src/app/core/auth.guard.ts`
- `apps/web/src/app/core/role.guard.ts`
- `apps/web/src/app/core/worker-status.guard.ts`
- `apps/web/src/app/app.routes.ts`

### Base de datos

- `supabase/migrations/202611140001_create_auth_profile_trigger.sql`
- `supabase/migrations/202611140002_create_auth_rls_policies.sql`
