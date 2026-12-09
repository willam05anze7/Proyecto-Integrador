# PostgreSQL de ensayo en Windows

1. Consulta `SHOW server_version;` en Supabase SQL Editor y elige la misma versión mayor para el ensayo. PostgreSQL 17 es una opción de ensayo para las características que usa el repositorio, como RLS, GiST, `btree_gist` y PL/pgSQL. Descarga el ZIP x64 de [la página oficial de PostgreSQL para Windows](https://www.postgresql.org/download/windows/). También se puede usar el instalador interactivo con el servidor y las herramientas de línea de comandos en un directorio independiente. El ZIP permite preparar el clúster manualmente sin registrar un servicio de Windows. Conserva la distribución completa y sus extensiones.
2. Extrae los binarios en una carpeta nueva. Ajusta `$pgBin` a la ruta que contiene `initdb.exe`. Crea el directorio de datos mediante `initdb`. Introduce una contraseña exclusiva del laboratorio cuando se solicite.

```powershell
$pgBin = 'C:\herramientas\pgsql\bin'
$pgData = Join-Path $env:LOCALAPPDATA 'AutoRuta\autoruta-pg-55907'
& (Join-Path $pgBin 'initdb.exe') --version
if (Test-Path -LiteralPath $pgData) { throw 'Ya existe el directorio de datos. Revisa su origen antes de continuar.' }
& (Join-Path $pgBin 'initdb.exe') -D $pgData -U autoruta_test -A scram-sha-256 -W -E UTF8
```

3. Inicia el clúster exclusivo en loopback con la marca exigida por la suite. Comprueba el usuario, el puerto, el directorio y la marca antes de ejecutar la prueba.

```powershell
& (Join-Path $pgBin 'pg_ctl.exe') -D $pgData -l (Join-Path $pgData 'servidor.log') -o '-h 127.0.0.1 -p 55907 -c autoruta.isolated_test=on' -w start
& (Join-Path $pgBin 'pg_isready.exe') -h 127.0.0.1 -p 55907
& (Join-Path $pgBin 'psql.exe') -X -W -h 127.0.0.1 -p 55907 -U autoruta_test -d postgres -c "SELECT current_user, inet_server_port(), current_setting('listen_addresses'), current_setting('data_directory'), current_setting('autoruta.isolated_test', true);"
```

4. Desde la raíz de AutoRuta, ejecuta el ensayo. La contraseña se solicita sin mostrar su valor y se retira del entorno de la terminal al finalizar. La suite crea una base sintética nueva después de verificar la identidad del clúster.

```powershell
$env:NODE_PATH = Join-Path $env:TEMP 'autoruta-test-deps\node_modules'
$env:AUTORUTA_RUN_ISOLATED_TEST = '1'
$env:AUTORUTA_TEST_FINANCE_LINK = '1'
$pgCredential = Get-Credential -UserName autoruta_test -Message 'Contraseña de PostgreSQL de ensayo'
$env:PGPASSWORD = $pgCredential.GetNetworkCredential().Password
try { node .\docs\migraciones\pruebas\07_reservas.cjs }
finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
```

5. Para detener exclusivamente ese clúster, conserva las mismas variables de ruta en la terminal.

```powershell
& (Join-Path $pgBin 'pg_ctl.exe') -D $pgData -m fast -w stop
```
