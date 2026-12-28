# FincaData · Descargador de municipios del Catastro (Windows)

Descarga las parcelas y los edificios de los municipios que elijas y los guarda en la cuenta de FincaData,
igual que «Ajustes → Descargar municipios» de la web, pero sin tener la web abierta.

El Catastro solo responde a conexiones desde España: ejecútalo en un ordenador en España.

## Uso

1. Descarga `FincaData-Descargador.zip` de la página de versiones del repositorio y descomprímelo en una carpeta
   (por ejemplo `C:\FincaData`).
2. Haz doble clic en `FincaData-Descargador.exe`.
   - Si Windows avisa de que es una aplicación desconocida: «Más información» → «Ejecutar de todas formas».
3. Escribe el correo y la contraseña de tu cuenta de administrador de FincaData (la contraseña no se guarda).
4. Escribe los municipios separados por comas (`Alella, Teià, El Masnou`) o `provincia Barcelona`.
5. Confirma y deja la ventana abierta. Las zonas que no respondan se reintentan solas cada 10 minutos
   (hasta 12 veces). Puedes cerrar la ventana cuando quieras: lo descargado ya está guardado.

## Actualización automática cada mes

Con el Programador de tareas de Windows:

1. Abre «Programador de tareas» → «Crear tarea básica».
2. Nombre: `FincaData Catastro`. Desencadenador: «Mensualmente» (por ejemplo, el día 1 a las 3:00).
3. Acción: «Iniciar un programa» → `C:\FincaData\FincaData-Descargador.exe`, argumentos: `--auto`.
4. En las propiedades de la tarea marca «Activar el equipo para ejecutar esta tarea» si quieres que se haga
   aunque el ordenador esté en reposo.

Con `--auto` repite los últimos municipios elegidos y vuelve a bajar solo las zonas con más de 30 días.

## Archivos que crea junto al programa

- `fincadata-descargador.json`: correo, municipios elegidos y la sesión (nunca la contraseña).
- `fincadata-descargador.log`: registro de cada descarga.
- `fincadata-municipios.json`: lista de municipios (se renueva cada 60 días).

## Para generar el .exe

```
bun build descargar.js --compile --target=bun-windows-x64 --outfile FincaData-Descargador.exe
```
