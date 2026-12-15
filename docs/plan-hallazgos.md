# Plan de implementación — hallazgos del análisis (2026-12-15)

Cada arreglo empieza con una prueba que reproduce el problema (hoy falla) y termina
con `npm test`, `npm run compile` y el chequeo de encoding de `CLAUDE.md`.
Las marcas **[P#]** remiten a la prueba de comprobación que confirmó el problema.

Severidad: 🔴 rompe el JCL o pierde trabajo · 🟠 resultado engañoso · 🟡 mejora.

---

## Fase 1 — Que la extensión nunca deje un JCL roto 🔴

| # | Problema | Qué se hace | Dónde |
|---|---|---|---|
| 1 | **Bloque con continuación sin `DD`.** Si el `JOBLIB` sigue en una línea como `//             DISP=SHR`, se reemplaza solo la primera línea y la continuación queda colgando: JCL inválido. [P1] | El fin del bloque debe incluir las continuaciones (línea anterior termina en coma). | `findBlockEnd` en motor **y** detector (código duplicado) |
| 2 | ✅ *Resuelto 2026-12-15.* **Data en línea sin proteger** cuando el DD es `//PASO1.SYSIN DD *` (override de PROC) o lleva `@#$` (`//SYS$IN DD *`). Se modifican los datos: se rompe la Regla 2. [P2, P12] | Aceptar `paso.ddname` y caracteres nacionales en el nombre del DD. | `jclParser.ts` (`INLINE_DATA_START_REGEX`, `DD_STANDARD_REGEX`) |
| 3 | **`DD *` sin `/*` final.** Todo lo que sigue queda tratado como data y no se cambia nada, con 0 reemplazos y sin aviso. [P3] | En `DD *`, una línea que empieza con `//` también cierra los datos (como hace z/OS). | `jclParser.ts` |
| 4 | **`DD DATA,DLM=@@`.** Se toma `/*` como fin aunque el delimitador sea otro, y los datos posteriores se modifican. [P6] | Leer `DLM=` y cerrar solo con ese delimitador. | `jclParser.ts` |
| 5 | **Pasarse de la columna 71.** Un prefijo más largo empuja el texto más allá de la 71 y corre los números de secuencia de las columnas 73-80. Sin aviso. [P5] | Conservar las columnas 73-80 en su lugar. Si los operandos no caben en la 71, **no cambiar esa línea** y avisar. | `replacementEngine.ts` |
| 6 | **Bloque desconocido se pisa igual.** Un `STEPLIB` con contenido que no coincide con ninguna plantilla se reemplaza completo y se pierde lo que tenía. | ❓ *Decisión tuya:* reemplazar solo si coincide con alguna plantilla, o reemplazar siempre y avisar. | `applyBlockTemplates` |

## Fase 2 — No perder trabajo 🔴

| # | Problema | Qué se hace | Dónde |
|---|---|---|---|
| 7 | **Restaurar después de dos cambios** (DESA→TEST→PROD) deja el JCL en TEST, dice "restaurado a su estado original" y **borra el `.bak`** que tenía el original de verdad. | Guardar el texto original solo en el primer cambio; si el deshacer no llega a él, usar el `.bak`. | `extension.ts` (`applyEnvironment`, `restoreOriginal`) |
| 8 | **`.bak` viejo de otra sesión.** Nunca se reescribe: si quedó uno de hace semanas, "Restaurar" vuelve a esa versión y se pierde todo lo hecho después. | Guardar en el backup cuándo se tomó y de qué texto partió; si el archivo cambió fuera de la extensión, reemplazar el backup. | `backupService.ts` |
| 9 | ✅ *Resuelto 2026-12-15.* **JSON con un error de tipeo + panel visual.** El panel abre vacío y al guardar **sobrescribe el archivo**, perdiendo todas las reglas. | Si el archivo existe y no se puede leer, no abrir el panel; avisar y ofrecer abrir el JSON. | `configVisual` en `extension.ts` |
| 10 | ✅ *Resuelto 2026-12-15.* **Botón "Recargar" del panel** muestra la configuración de cuando se abrió el panel, no la del archivo. Si después se guarda, se deshacen cambios hechos a mano en el JSON. | "Recargar" lee el archivo de nuevo. Un solo panel abierto a la vez. | `configWebView.ts` |
| 11 | **Renombrar un ambiente en el panel** (TEST → QA) borra todos sus valores. Un ambiente nuevo sin valores desaparece al recargar. | Al renombrar, mover los valores; guardar la lista de ambientes en el JSON (campo nuevo `environments`, opcional, con esquema). | `media/configWebView.js`, esquema, `config.types.ts` |
| 12 | **Archivos abiertos desde el mainframe (Zowe)** *(probable, sin confirmar)*: el `.bak` se intenta escribir en una ruta que no existe, falla, y la extensión se niega a cambiar el JCL. | Para archivos que no están en disco, usar backup en memoria (ya existe para archivos sin guardar). | `backupService.ts` |

## Fase 3 — Avisos honestos 🟠

| # | Problema | Qué se hace |
|---|---|---|
| 13 | Las advertencias (bloque sin plantilla, ambiente sin valor) **solo van al panel de salida**. El usuario ve "JCL actualizado a PRODUCCION" aunque el cambio quedó a medias. | Mensaje de resultado con "con N advertencias — Ver detalle". |
| 14 | Después de un cambio a medias, la barra de estado afirma el ambiente destino y oculta que el JCL quedó **Mixto**. | Solo fijar el ambiente si no hubo advertencias; si no, volver a detectar. |
| 15 | Un JSON válido pero con forma equivocada (ej. `prefixMappings` como objeto) **hace fallar** la extensión. [P7] | Validar la forma al cargar y avisar qué está mal. |
| 16 | Un prefijo que aparece en **dos reglas** se resuelve con la primera sin avisar. Lo mismo con datasets completos repetidos. | ✅ *Panel resuelto 2026-12-15:* al guardar avisa del prefijo repetido y pregunta Sobrescribir / No sobrescribir / Cancelar; nunca guarda los dos. **Pendiente:** el mismo aviso para datasets completos, y para repetidos escritos a mano en el JSON (avisar al cargar). |
| 17 | `SYS1`, `CEE` y demás librerías del sistema salen **siempre** como "prefijos desconocidos". | ✅ *Resuelto 2026-12-15:* `ignoredPrefixes` en la configuración, el panel y el clic derecho. |

## Fase 4 — Cubrir más JCL real 🟡

| # | Problema | Qué se hace |
|---|---|---|
| 18 | `DSNAME=` (sinónimo de `DSN=`) no se reconoce. [P4] | Aceptar ambos, en motor y detector. |
| 19 | Un bloque con espacios al final o con números de secuencia **no se detecta** (con archivos bajados del mainframe es lo normal). [P9] | Comparar ignorando columnas 73-80 y espacios finales. |
| 20 | Se modifica el texto del **comentario al final** de una sentencia y las sentencias JES2 (`/*JOBPARM`). [P10, P11] | Cortar la línea en el campo de comentarios; no tocar `/*` fuera de datos. |
| 21 | La regla `CLASS` también cambia el `CLASS=` de una sentencia `OUTPUT` (clase de SYSOUT, otra cosa). | ❓ *Decisión tuya:* permitir limitar una regla a un tipo de sentencia (`JOB`, `EXEC`, `OUTPUT`). |
| 22 | Detector y motor no ven lo mismo: el detector ignora `CLASS(A)`, el `SYSIN` de IDCAMS y el `SYSTSIN`. [P8] | Compartir el código entre ambos (de paso elimina la duplicación que advierte `CLAUDE.md`). |
| 23 | El panel genera líneas de librería que pasan la columna 71 con datasets largos y no valida el nombre del DD (máx. 8). | Validar en el panel antes de guardar. |
| 24 | En el panel, `PRODUCCIÓN` y `PRODUCCION` salen como dos ambientes distintos; para el motor son el mismo. | Unificar como hace el motor. |

## Fase 5 — Orden y publicación 🟡

| # | Problema | Qué se hace |
|---|---|---|
| 25 | **README con texto cortado** (se perdieron las rayas `—`): "trabajoDESARROLLO", "alcanzapor", una frase incompleta en Librerías. Se publica en el Marketplace. | Reescribir esos párrafos. |
| 26 | ✅ *Resuelto 2026-12-15.* `publisher` era `ccastillo` en `package.json`, pero la cuenta de publicación es `ccasti10`. Por eso VS Code tenía dos copias instaladas y la vieja (sin el arreglo de IDCAMS) era la activa. | Decidido: `ccasti10`, igual que el repo. |
| 27 | ✅ *Resuelto 2026-12-15.* El paquete `.vsix` incluiría `AGENTS.md` y `.serena/`. | Agregarlos a `.vscodeignore` (y `.serena/` a `.gitignore`). |
| 28 | `CLAUDE.md` dice que faltan `language-configuration.json` y `README.md` (ya existen) y que hay un ejemplo en `ejemplos/` (está fuera de git). | Actualizar. |
| 29 | La especificación pide un comando "Cambiar a [Ambiente]" por ambiente y que los DD de datos que se pueden tocar sean configurables; hoy IDCAMS/SYSTSIN están fijos en el código. | ❓ *Decisión tuya:* implementarlo o ajustar la especificación. |
| 30 | `engines.vscode: ^1.125.0` impide instalar en VS Code más antiguos (frecuente en empresas). | Bajar al mínimo que realmente se usa. |
| 31 | La lógica de restaurar no tiene pruebas (depende de VS Code). | Separarla en una pieza que se pueda probar, como `core/`. |

## Hallazgos reportados en la sesión

| # | Problema | Estado |
|---|---|---|
| 32 | **Los datasets de los pasos de borrado no se convertían.** En el caso reportado (`DELETE  PCRE... PURGE NONVSAM`) el código ya lo hacía, pero VS Code ejecutaba la copia vieja (#26). Al revisarlo aparecieron otras formas que sí fallaban: `DELETE 'X'`, `DELETE -` con el dataset abajo, `DELETE (X Y)`, `DEL`, `THEN DELETE`, `ALTER ... NEWNAME(X)`, IDCAMS llamado desde un PROC, `PASO.SYSIN` y `DELETE` de TSO en `SYSTSIN`. | ✅ Resuelto 2026-12-15 (`core/controlStatementScanner.ts`, 12 pruebas nuevas). |
| 33 | Otros comandos IDCAMS que nombran datasets y todavía no se convierten: `REPRO INDATASET(X)/IDS(X)`, `OUTDATASET(X)/ODS(X)`, `LISTCAT ENTRIES(X)/LEVEL(X)`. | Pendiente. Se resuelve con el mismo scanner. |
| 35 | ✅ *Resuelto 2026-12-15 (ahora "Grupo").* En el panel, la etiqueta **"Prefijo origen"** hace creer que solo ese prefijo se convierte y que hay que crear una tarjeta por cada ambiente. En realidad cada tarjeta es un grupo de equivalentes: cualquiera de sus valores (`PCRE`, `DCRE`, `TCRE`) se convierte al del ambiente elegido. | Pendiente. Cambiar la etiqueta (por ejemplo "Nombre del grupo") y explicarlo en la pestaña. |
| 36 | **El aviso de prefijos sin configurar se perdía** al cerrarse la notificación, y para agregarlos había que ir al panel. | ✅ Resuelto 2026-12-15: subrayado + panel Problemas, bombilla y clic derecho con carga rápida sugerida (opción A), e "Ignorar siempre". |
| 37 | **Escáner del JCL abierto** (pedido en la sesión): cargar de una vez lo que falta, incluidos parámetros como `PLAN`/`SYSTEM` sin regla y datasets que llevan un valor de ambiente por dentro (`DB2.DB2P.RUNLIB.LOAD`). | ✅ Resuelto 2026-12-15: comando "Analizar JCL" (`core/jclAnalyzer.ts`, panel de análisis). Solo el JCL abierto, por decisión del usuario. |
| 38 | El escáner trataba los datasets del `JOBLIB` como prefijos sueltos; el usuario aclaró que ese bloque se cambia entero (cada ambiente con sus librerías). Además pidió que **al abrir un JCL no se marque nada** si no se ejecuta "Analizar JCL". | ✅ Resuelto 2026-12-15: los `JOBLIB`/`STEPLIB` sin plantilla se ofrecen como librería; las marcas solo existen mientras el panel de análisis está abierto. |
| 39 | Un `STEPLIB` distinto en cada paso no se puede configurar: la plantilla se aplica por nombre a todos los `STEPLIB` del JCL (relacionado con el #6). | Pendiente. Requiere plantillas por paso (`PASO.STEPLIB`) en el motor. |
| 40 | El diseño de los paneles se veía "típico de IA" (tarjetas, pastillas, burbujas) y los nombres salían con serifa. `MSGCLASS` se proponía aunque no cambia. | ✅ Resuelto 2026-12-15: estilo nativo de VS Code (tablas, una columna por ambiente) en los dos paneles, fuente de respaldo, `MSGCLASS` fuera de los candidatos. |
| 41 | Con varios `jcl-environments.json` (copias viejas en `.claude/worktrees/`) la extensión tomaba "el primero" en un orden no garantizado: el panel mostraba una sola regla y parecía que se había perdido la configuración. | ✅ Resuelto 2026-12-15: `core/configPick.ts` ignora carpetas ocultas y elige siempre el más cercano a la raíz. |
| 34 | El detector no mira los comandos IDCAMS ni TSO: un JCL cuyo ambiente solo se ve en los `DELETE` sale **N/D** en la barra de estado. | Pendiente, va con el #22. |

---

## Orden sugerido

1. **Fase 1 y 2 primero**, un cambio por problema, en una rama propia.
2. Fase 3 junto con la 2 donde tocan lo mismo (`extension.ts`).
3. Fases 4 y 5 según prioridad; la 5 antes de publicar.

Decisiones pendientes: **#6, #21, #29**.
