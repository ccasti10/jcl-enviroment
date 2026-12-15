# Changelog

## [Sin publicar]

### Changed

- Cada ambiente tiene su color en los dos paneles (Producción en rojo) y las
  columnas van por ciclo de vida: Desarrollo → Test → Producción. En cada valor
  se marca solo lo que cambia (la `D` de `DXPL`, la `D` de `DB2D`).
- El análisis abre con un resumen: pendientes, librerías, prefijos, ya
  configurados y una barra de avance.
- Configuración con menú lateral (cantidad de reglas y filas con error por
  sección) y validación en la fila: prefijos de más de 8 caracteres, datasets
  inválidos, líneas que pasan de la columna 71 y repetidos. Los errores de
  formato impiden guardar.
- Rediseño de los paneles de configuración y de análisis con el estilo del
  editor de Configuración de VS Code: tablas planas con una columna por
  ambiente, valores editables en el lugar y sin tarjetas.
- En Prefijos, la columna "Prefijo origen" pasa a llamarse "Grupo": cualquier
  valor de la fila se convierte al del ambiente elegido.
- El escáner ya no propone `MSGCLASS`, que no cambia entre ambientes.

### Added

- **Precarga de ambientes**: al escribir el nombre de un dataset completo (por
  ejemplo `PAAA.NW.PROCESO.COMPLETO.OPC`) o de un grupo de prefijos, los demás
  ambientes se completan solos cambiando solo lo que depende del ambiente. Las
  sugerencias se ven en gris y nunca pisan lo que escribiste.
- **Probador en vivo** al pie del panel de configuración: escribes un dataset
  o pegas líneas de JCL y ves en qué se convierte en cada ambiente, con lo que
  cambia marcado y la regla que lo cambió. Usa las reglas en pantalla, aunque
  todavía no estén guardadas.
- Comando **Analizar JCL** (paleta y clic derecho): revisa el JCL abierto y junta
  en un panel todo lo que depende del ambiente y no tiene regla (prefijos,
  datasets que llevan un valor de ambiente por dentro como `DB2.DB2P.RUNLIB.LOAD`,
  y parámetros como `MSGCLASS` o `PLAN`), con valores sugeridos, para guardarlo
  de una vez. Los números de línea llevan al JCL.
- El análisis ofrece los `JOBLIB`/`STEPLIB` sin plantilla como **librería** (una
  lista de datasets por ambiente, que se cambia como bloque entero), en vez de
  tratar cada dataset del bloque como prefijo suelto.
- Mientras el análisis está abierto, lo pendiente queda **subrayado** en el JCL
  y en el panel **Problemas**. Al abrir un JCL sin analizarlo no se marca nada.
- Sobre un prefijo marcado, la bombilla o el **clic derecho** permiten
  agregarlo con una carga rápida (un valor por ambiente, ya sugerido según el
  patrón de las reglas existentes) o ignorarlo siempre.
- `ignoredPrefixes` en la configuración y en el panel: prefijos iguales en todos
  los ambientes (SYS1, DB2...) que no se cambian ni se avisan.
- El panel avisa si la configuración cambió por fuera mientras estaba abierto.
- Al guardar el panel, si un prefijo está en dos tarjetas, avisa y pregunta si
  sobrescribir (queda en la tarjeta nueva) o no (queda en la anterior). Nunca se
  guardan los dos: el motor usaría el primero sin avisar.

### Fixed

- Con varios `jcl-environments.json` en el workspace, la extensión podía cargar
  una copia vieja dentro de una carpeta oculta y parecía que la configuración
  se había perdido. Ahora ignora las carpetas ocultas y elige siempre el más
  cercano a la raíz, y avisa cuáles ignoró.
- Los nombres y valores de los paneles salían en letra con serifa cuando el
  panel no encontraba la fuente del editor.
- Con un `jcl-environments.json` dañado, el panel se abría vacío y al guardar
  borraba todas las reglas. Ahora no se abre y ofrece abrir el JSON.
- "Recargar" en el panel mostraba la configuración de cuando se abrió; ahora la
  lee de nuevo. Solo puede haber un panel abierto.
- Los datasets de los pasos de borrado ahora cambian de ambiente también cuando
  el `DELETE` usa comillas (`DELETE 'PROD.A.B'`), lleva el dataset en la línea
  siguiente (`DELETE -`), borra una lista (`DELETE (A.B C.D)`), se escribe `DEL`
  o va después de `THEN`/`ELSE`.
- El `NEWNAME(...)` de un `ALTER` también cambia de ambiente.
- El `SYSIN` de un paso que llama a un PROC de IDCAMS (sin `PGM=IDCAMS` a la
  vista) se reconoce cuando todos sus comandos son de IDCAMS.
- El `DELETE` de TSO dentro de `SYSTSIN` cambia de ambiente.
- La data de un `//PASO1.SYSIN DD *` o de un DD con `@`, `#` o `$` en el nombre
  quedaba sin proteger y se modificaba.
- Un paso que llama a un PROC ya no hereda el programa del paso anterior.
- El identificador del publicador pasa a ser `ccasti10`, igual que el repositorio.

## [0.1.0] - 2026-08-11

### Added

- Cambio de referencias de ambiente en scripts JCL.
- Soporte para ambientes de Desarrollo, Test y Producción.
- Configuración visual de ambientes.
- Configuración mediante `jcl-environments.json`.
- Restauración del JCL original.
- Soporte para archivos `.jcl`, `.jclinc`, `.proc` y `.prc`.