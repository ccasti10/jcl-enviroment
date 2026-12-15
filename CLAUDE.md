# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Proyecto

Extensión de VS Code (TypeScript, CommonJS) que cambia las referencias de ambiente (DESARROLLO / TEST / PRODUCCION) dentro de scripts JCL de mainframe. La especificación funcional completa está en `docs/spec.md` y es la fuente de verdad del comportamiento esperado.

## Comandos

```bash
npm run compile      # tsc -p ./  → out/
npm run watch        # tsc en modo watch
npm run package      # vsce package → .vsix
npx tsc -p ./ --noEmit   # typecheck sin emitir
npm test             # mocha sobre src/test/**/*.test.ts
```

Para probar la extensión: F5 en VS Code (launch config `Run Extension`, corre `npm: compile` como preLaunchTask y abre un Extension Development Host).

Para acotar la corrida de tests:

```bash
npx mocha 'src/test/replacementEngine.test.ts'              # un archivo
npx mocha 'src/test/**/*.test.ts' -g "comentarios"          # un test por nombre
```

`.mocharc.json` solo carga `ts-node/register`; el glob vive en el script `test` de `package.json` a propósito. Si se pusiera `spec` en `.mocharc.json`, mocha lo **suma** al argumento de la línea de comandos en vez de reemplazarlo, y pasar un archivo suelto seguiría corriendo la suite entera.

Los tests cubren `core/` (parser, motor, detector) y el render del webview — ninguno importa `vscode`, por eso corren sin el Extension Host.

`src/test/webview.test.ts` es el único que no prueba TypeScript: ejecuta `media/configWebView.js` con el módulo `vm` sobre un DOM de mentira y fija las invariantes de accesibilidad del render (cada campo con su `<label for>` apuntando a un id existente, ids únicos, `aria-label` propio en el botón destructivo, estados vacíos con explicación). ts-node carga estos tests como ES module, así que **`__dirname` no existe**: usa `process.cwd()` para rutas a assets, que mocha corre desde la raíz.

## Encoding: todo el repo es UTF-8

Los fuentes estuvieron guardados en ISO-8859-1, y eso rompía en silencio todos los mensajes al usuario: `tsc` los lee como UTF-8, encuentra bytes inválidos y emite U+FFFD, así que el `out/` publicado mostraba `configuraci?n`. Ya están convertidos; no vuelvas a guardar nada en ISO-8859-1.

El daño es irreversible una vez escrito (U+FFFD no recuerda qué carácter era), así que conviene chequearlo antes de publicar. Como `out/` está versionado, el chequeo cubre fuentes y build de una sola vez:

```bash
grep -rl $'\xef\xbf\xbd' --exclude-dir=.git --exclude-dir=node_modules .   # debe salir vacío
```

Cuidado con `package.json`: sus textos (`description`, los `title` de comandos, las `description` de settings) se publican en el marketplace y salen en la paleta de comandos, y ya vinieron con U+FFFD grabado una vez.

## Arquitectura

Flujo de una operación: `extension.ts` → `JclParser` → (`EnvironmentDetector` para leer estado | `ReplacementEngine` para mutar) → edición del `TextDocument`.

### `core/jclParser.ts` — el guardián de las reglas inquebrantables

Convierte texto en `ParsedLine[]` con un flag `isMutable`. **Toda** la protección de comentarios (`//*`) y de datos en línea (bloques entre `DD *`/`DD DATA` y `/*` en columna 1) vive aquí, como `isMutable: false`. El detector y el motor jamás re-inspeccionan el texto para decidir si pueden tocar una línea: confían en `isMutable`. Si añades una regla de protección nueva, va en el parser, no en los consumidores.

### `core/replacementEngine.ts` — orden de prioridad

`applyEnvironmentToText()` aplica en este orden, y el orden importa:

1. **Block templates** (`applyBlockTemplates`): reemplaza bloques enteros DD + continuaciones anónimas (`//        DD ...`), pudiendo cambiar la cantidad de líneas. Las líneas insertadas se marcan `fromTemplate: true` y quedan exentas de los pasos siguientes (la plantilla se copia tal cual, preservando columnas). Cuenta **1 solo reemplazo** por bloque. Si falta la plantilla del ambiente destino, el bloque entero se marca inmutable y se emite un warning en vez de dejarlo a medias.
2. **Complete dataset rules** (mapeo exacto de DSN completo) — mayor prioridad que los prefijos.
3. **Prefix mappings** (primer segmento del DSN antes del punto). Un prefijo que no matchea ninguna regla se acumula en `unknownPrefixes` y no se toca.
4. **Parameter rules** (`CLASS=`, etc.). `DSN` se excluye explícitamente aquí porque ya lo maneja el paso de datasets. Solo sustituye si el valor actual es uno de los valores conocidos de la regla, para no pisar valores ajenos.

**Excepción a la Regla 2 (data en línea):** los datasets que nombran los comandos de IDCAMS y de TSO sí se cambian. `findIdcamsData()` decide qué bloques son IDCAMS: los de un step `PGM=IDCAMS`, o el `SYSIN` de un step que llama a un PROC cuando `looksLikeIdcams()` ve que **todos** sus comandos son verbos de IDCAMS (así no se toca el SYSIN de un SORT). Dentro de esos bloques y de `SYSTSIN`, `core/controlStatementScanner.ts` ubica el primer operando de `DELETE`/`DEL`/`ALTER` siguiendo comillas, listas `( ... )`, continuaciones `-`/`+` entre líneas y comentarios `/* */`. Guarda estado entre líneas: el motor crea uno nuevo en cada `InlineDataStart` y le pasa las líneas en orden. `NAME(`/`NEWNAME(`/`RELATE(`/`PATHENTRY(` siguen saliendo por regex.

El parser distingue `execProgram` (`EXEC PGM=`) de `execProcedure` (`EXEC NOMBRE` o `EXEC PROC=`); cada `EXEC` reinicia ambos, así que un step que llama a un PROC no hereda el programa del anterior. El nombre del DD acepta `PASO.DDNAME` (override de PROC) y `@#$`; `inlineDataDd` guarda solo el DDNAME, sin el paso.

**Prefijos desconocidos con ubicación:** `findUnknownPrefixes(text)` hace el **mismo recorrido** que `applyEnvironmentToText` (ambos pasan por `run()`), pero hacia un ambiente que no existe (`SCAN_ONLY_ENVIRONMENT`). Así no reemplaza nada y las columnas que registra `resolveDataset` (parámetro `start`) son las del texto original. No escribas un recorrido aparte para ubicar prefijos: se desincronizaría del motor y subrayaría datasets que el cambio sí convierte, o al revés. `ignoredPrefixes` se filtra en el mismo punto, así que no se avisa ni al cambiar ni al subrayar.

El resultado (`ReplacementResult`) nunca lanza excepciones: acumula `warnings` y `unknownPrefixes` que `extension.ts` muestra como notificaciones y vuelca al output channel `JCL Switcher`.

### `core/environmentDetector.ts` — scoring y ambigüedad

Recorre el mismo `ParsedLine[]` sumando puntos por ambiente:

| Evidencia | Puntos |
|---|---|
| Bloque coincide exactamente con una plantilla | 100 |
| DSN coincide con una `completeDatasetRule` | 100 |
| Prefijo de DSN coincide con un `prefixMapping` | 20 |
| Parámetro coincide (ej. `CLASS=D`) | 1 |

Empate en el puntaje máximo → `isAmbiguous: true` → la status bar muestra `$(warning) JCL: Mixto` y `switchEnvironment` **bloquea** el cambio hasta que el usuario ejecute `markAs`. Los pesos están calibrados para que un `CLASS=` compartido entre DEV y TEST no decida por sí solo.

### Código duplicado deliberado entre detector y motor

`DSN_REGEX`, `ANONYMOUS_DD_REGEX`, `findBlockName`, `findBlockEnd`, `normalize`, `escapeRegExp` y `areArraysEqual` están **copiados** en `environmentDetector.ts` y `replacementEngine.ts`. Si cambias uno, cambia el otro o detección y reemplazo divergen (síntoma clásico: la extensión detecta PRODUCCION pero al cambiar reporta 0 reemplazos).

### `normalize()`: los ambientes no son un enum

No hay lista fija de ambientes. Los nombres salen de las **claves** de la config del usuario (`getKnownEnvironments()` los recolecta de los cuatro modelos de reglas). Toda comparación de ambientes, prefijos y datasets pasa por `normalize()`: NFD + quitar diacríticos + trim + uppercase. Por eso `PRODUCCIÓN`, `produccion` y `Produccion` son la misma clave, y `envOriginal` guarda la etiqueta original para mostrarla en la UI.

### Configuración: `jcl-environments.json`

Resolución en `core/configLoader.ts`: setting `jclSwitcher.configFilePath` (absoluto, o relativo al primer workspace folder) → si está vacío, **todos** los `jcl-environments.json` del workspace pasan por `core/configPick.ts`: se descartan las carpetas ocultas (`.claude`, `.git`...) y `node_modules`, y gana el más cercano a la raíz (a igual profundidad, el primero alfabético). Nunca "el primer match": VS Code no garantiza el orden y llegó a cargar una copia vieja de `.claude/worktrees/`, con lo que parecía que la configuración se había perdido. Los ignorados se avisan una vez en el canal de salida. Un `FileSystemWatcher` sobre ese glob recarga config y detector en caliente. Los cuatro modelos de reglas están tipados en `core/config.types.ts` y validados vía `jcl-environments.schema.json` (asociado por `contributes.jsonValidation`). Ejemplo funcional en `ejemplos/`.

### Restauración en dos capas (`restoreOriginal`)

Capa 1: `executeCommand('undo')` y se **verifica** que el texto resultante sea igual a `lastOriginalTexts` — si no coincide, cae a capa 2. Capa 2: `.jcl.bak` escrito por `BackupService.ensureBackup()` antes del primer cambio (nunca sobrescribe uno existente; para documentos untitled usa un backup en memoria). Si el backup falla, `applyEnvironment` aborta sin tocar el archivo.

El estado por documento en `extension.ts` (`manualOverrides`, `detectionCache`, `lastOriginalTexts`, `extensionEditedDocuments`) se indexa por `document.uri.toString()` y se limpia en `onDidCloseTextDocument`.

### `unknownPrefixes.ts` — subrayado, bombilla y carga rápida

**Las marcas son a pedido:** al abrir un JCL no se marca nada. `analyzed` guarda los documentos con el análisis encendido; `analyze()` lo enciende y el `onClose` del panel de análisis lo apaga (también al pasar a analizar otro JCL). `update()` no publica nada fuera de ese conjunto. Fue un pedido explícito del usuario: no lo vuelvas automático.

Dentro de un `JOBLIB`/`STEPLIB` sin plantilla no se marca cada prefijo: se marca el nombre del bloque (código `libreria-sin-plantilla`) y la bombilla lleva a "Analizar JCL", porque ese bloque se configura entero como librería.

`UnknownPrefixFeature` publica los prefijos desconocidos como `Diagnostic` (código `prefijo-desconocido`), ofrece la bombilla (`CodeActionProvider`) y mantiene la clave de contexto `jclSwitcher.cursorOnUnknownPrefix`, que es la condición `when` del clic derecho en `package.json`. `extension.ts` llama a `updateAll()` dentro de `refreshConfig()` **antes** de volver, porque `addPrefix` cuenta los subrayados resueltos justo después de guardar.

Agregar o ignorar relee el JSON del disco antes de modificarlo (`loadForEdit`) y **se niega** si el archivo existe pero no se puede leer: escribir encima borraría todas las reglas. La lógica de sugerencias y de conflictos vive en `core/prefixConfig.ts` (sin `vscode`, con pruebas); la misma regla de repetidos que el panel, pero en TypeScript: el panel es JS plano y no comparte código.

### Escáner: `core/jclAnalyzer.ts` + `webview/analysisWebView.ts`

**Librerías primero:** `findLibraryBlocks()` encuentra los `JOBLIB`/`STEPLIB` sin plantilla con el mismo recorrido que `findBlockEnd` del motor, y `offerableLibraries()` descarta los que tienen líneas con continuación o sin `DSN=`, y los nombres que aparecen con contenido distinto (un `STEPLIB` por paso): la plantilla se aplica por nombre a todos, así que uno solo los pisaría. Los datasets de los bloques ofrecidos **se excluyen** de prefijos y datasets sueltos. Al guardar, el ambiente actual sin cambios conserva las líneas originales (`rawLines`) para que la detección lo reconozca y volver a él no reformatee; el resto se genera con `buildLibraryLine()`, que debe ser idéntica a la de `media/configWebView.js` para que la pestaña Librerías lo reconozca.

`analyzeJcl(config, text, environment)` arma el inventario del JCL abierto a partir de `engine.findDatasets()` (todos los datasets que el motor recorre, con su `DatasetKind`), así que solo reporta lo que un cambio de ambiente de verdad tocaría. Los "datasets que cambian por dentro" salen de cruzar cada calificador (desde el segundo) con los valores de `parameterRules` del ambiente actual de 3 o más caracteres (`DB2P`); los más cortos (`A`, `D`) aparecerían por casualidad. Los parámetros se buscan en las mismas líneas donde el motor aplica `parameterRules`, más una lista corta de candidatos (`CANDIDATE_PARAMETERS`) que se proponen **sin marcar**. `applyAnalysisChoices()` guarda todo de una vez y llama a `decide` por cada prefijo repetido; `undefined` cancela sin escribir nada.

El panel (`media/analysisWebView.js`) es JS plano como el de configuración; `renderResultHtml()` es pura para poder probar etiquetas e ids con `vm` (`src/test/analysisWebView.test.ts`). Hay un solo panel de análisis; al analizar otro JCL se reutiliza.

### WebView de configuración

Hay **un solo panel** a la vez (`currentPanel`). Recibe una función `loadConfig` y no una config fija: se llama al abrir y en cada "Recargar". `loadConfigForPanel()` en `extension.ts` falla si el JSON existe pero está dañado, para que el panel no se abra vacío y lo pise al guardar. `notifyConfigChanged()` avisa al panel si la config cambió por fuera, comparando contra `lastSyncedJson` (lo último que el panel cargó o guardó, para no avisarse a sí mismo).

`src/webview/configWebView.ts` genera el HTML; `media/configWebView.js` y `.css` son assets planos que **no pasan por tsc** (`rootDir` es `src`) — se cargan tal cual vía `asWebviewUri`. Ojo con la forma de los datos: en el estado del webview `blockTemplates` es un **array** de `{ name, templates }`, mientras que en la config persistida es un **objeto** `Record<name, Record<env, string[]>>`. La conversión ocurre en ambos sentidos dentro de `media/configWebView.js`.

Las secciones de reglas se dibujan con **un solo** par `renderSection`/`buildCard` guiado por el array `SECTIONS`; para agregar una sección nueva se añade una entrada ahí, no una función de render. Los nombres de clase que declara cada entrada (`headerClass`, `fieldClass`) son un **contrato con `collectState()`**, que lee el DOM por esos selectores para reconstruir la config: si cambias uno, el guardado se rompe en silencio.

#### El buscador esconde tarjetas, no deja de dibujarlas

Cuando una lista pasa de `SEARCH_THRESHOLD` (5) reglas aparece una barra de búsqueda en esa pestaña. `applyFilter()` marca con `.hidden` las tarjetas que no coinciden **sin sacarlas del DOM**, y eso no es cosmético: `collectState()` reconstruye la config leyendo las tarjetas dibujadas, así que una regla filtrada que no estuviera en el DOM desaparecería del JSON al guardar, sin ningún error visible. Si alguna vez hace falta re-renderizar solo lo que coincide, primero hay que hacer que `collectState()` trabaje sobre `state` en vez del DOM.

Los ids de la barra se derivan del `listId` (`prefix-list` → `prefix-search`, `prefix-count`, `prefix-toolbar`) en `searchId()`/`countId()`/`toolbarId()`; el HTML lo genera `searchBar()` en `configWebView.ts` siguiendo esa misma convención.

#### Librerías y Bloques son la misma configuración

`blockTemplates` se muestra en **dos pestañas**. `splitBlockTemplates()` lo parte al cargar: si todas las líneas de todos los ambientes de un bloque calzan con `LIBRARY_LINE_REGEX` (`//DDNAME   DD  DSN=x,DISP=SHR`, continuaciones sin nombre), ese bloque se edita en **Librerías** como una lista de datasets; cualquier otra cosa —otro `DISP`, parámetros extra— cae en **Bloques** y se sigue editando línea por línea. `buildConfig()` los fusiona de vuelta en el único `blockTemplates` que entiende el motor, generando las líneas con `buildLibraryLine()`.

No hay modelo nuevo ni migración: el JSON no cambió. Pero **generar y parsear tienen que seguir siendo inversos**; si divergen, un JOBLIB guardado desde Librerías reaparece en Bloques al recargar, sin ningún error visible. `src/test/webview.test.ts` fija ese ida y vuelta y el formato exacto de columnas. Si un mismo nombre existiera en las dos pestañas gana el bloque literal, porque se escribe después.

#### Prefijos repetidos: el guardado pregunta antes

Una tarjeta de prefijo es un grupo de equivalentes: el motor reconoce su `sourcePrefix` y **cualquiera** de sus valores por ambiente. Si un mismo valor está en dos tarjetas, el motor usa la primera sin avisar, así que `onSave()` pasa por `saveResolvingDuplicates()`: `findPrefixDuplicate()` busca el primer valor repetido entre tarjetas (comparando con el mismo `normalize` del motor, vía `prefixKey()`), muestra `#duplicate-dialog` y `resolvePrefixDuplicate()` quita **solo ese campo** de la tarjeta que pierde (la anterior si se sobrescribe, la nueva si no). Una tarjeta sin valores se descarta y, si perdió el valor que usaba como nombre, toma el primero que le queda. Repite hasta que no haya conflictos; recién ahí se envía el guardado. Cancelar (o Escape) no guarda nada.

#### Diseño: "nativo de VS Code" (elegido por el usuario)

Los dos paneles siguen el estilo del editor de Configuración de VS Code: planos, **sin tarjetas redondeadas, pastillas ni contadores en burbuja** (el usuario los rechazó por "diseño típico de IA"). Cada sección es una tabla con **una columna por ambiente**; los valores se editan en el lugar (subrayado fino, borde al enfocar) y el ambiente actual va en gris y de solo lectura. Las acciones secundarias son botones con aspecto de enlace.

En el panel de configuración cada regla sigue siendo un `div.card` aunque ya no se vea como tarjeta: **`card` es el selector que usan `collectState()` y `applyFilter()`**. La cabecera de cada tabla vive en `#<seccion>-head`, fuera de la lista, para no contar como regla. La cantidad de columnas se pasa con `style.setProperty('--envs', n)` desde JS: el CSP bloquea los atributos `style=""` en el HTML. Cada sección declara `layout: 'columns'` o `'stacked'` (Bloques: las líneas de JCL son largas, un ambiente debajo del otro). Los nombres de ambiente se ven en la cabecera, pero cada campo conserva su `<label for>` (oculto en columnas) por accesibilidad; las pruebas lo exigen.

**Piezas comunes (`media/panelCommon.js` y `.css`)**, cargadas antes del script y la hoja de cada panel: `orderEnvironments`/`environmentRole` (orden de ciclo de vida y color por ambiente; copia de `core/environmentOrder.ts`, y `environmentOrder.test.ts` verifica que las dos copias coincidan), y el **espejo de diferencias**. Un campo de texto no puede pintar parte de su contenido, así que detrás de cada campo hay un `.mirror` con el mismo texto invisible y `<mark>` en lo que cambia (`diffRange`: recorta el comienzo y el final comunes con los demás valores y agranda la marca hasta el **calificador entero**, `DXPL` y no solo la `D`: el usuario lo pidió así). Campo y espejo comparten caja, padding, borde y letra de ancho fijo en `.diffbox` (panelCommon.css): **si a uno de los dos le cambias padding, borde o fuente sin cambiar el otro, las marcas quedan corridas**. En Análisis se compara contra el ambiente actual; en Configuración, contra los demás valores de la fila.

En Configuración el menú es lateral (`.sidenav`, mismo patrón ARIA de tabs, ahora vertical) con contador de reglas y de filas con error por sección. `validateSections()` es pura y revisa formato de prefijos (8 caracteres), datasets (44), DD de librerías, líneas que pasan de la columna 71 y repetidos; `applyValidation()` marca el campo (`aria-invalid` + mensaje en la celda). Los errores de formato **bloquean el guardado**; los prefijos repetidos no, porque los resuelve el aviso de Sobrescribir. `init()` va **al final** del script: puede dibujar en el acto y las constantes de validación tienen que estar declaradas antes.

**Probador en vivo** (pie del panel de configuración, `.tester`, sticky): el panel no tiene el motor, así que manda `{ type: 'tryRules', input, environments, config: buildConfig(collectState()) }` y la extensión responde con `core/ruleTester.ts` → `tryRules()`, que usa el mismo `ReplacementEngine`. Prueba las reglas **en pantalla, sin guardar**. `requestId` descarta respuestas viejas mientras se escribe. Si todas las líneas son nombres sueltos (con o sin `DSN=`) los envuelve en una DD, los convierte y los desenvuelve; si no, corre el texto como JCL (bloques, parámetros, `SYSIN` de IDCAMS). Las razones salen de `ReplacementResult.usedRules`. Lo escrito y si está plegado se guardan con `vscode.setState`.

**Precarga de ambientes** (Prefijos y Datasets completos): al escribir el nombre de la regla, el panel manda `suggestRule` y la extensión responde con `core/ruleSuggest.ts` → `suggestRuleValues()`. Deduce el ambiente de lo escrito (prefijo ya configurado, o la letra con que empiezan las reglas de cada ambiente) y sugiere el resto con `suggestPrefix`/`suggestDataset` (prefijo + valores de ambiente por dentro, `DB2P → DB2D`). `mergeSuggestion()` llena **solo** campos vacíos o ya sugeridos (`data-suggested="true"`, en gris y cursiva); editar un campo le quita la marca y la precarga no lo vuelve a tocar.

La letra de datos siempre lleva respaldo: `var(--vscode-editor-font-family), ui-monospace, Menlo, Consolas, monospace`. Sin él, si el panel no encuentra la fuente del editor, cae en una letra con serifa (pasó).

El CSS solo puede usar variables `--vscode-*`; el CSP del panel es `default-src 'none'`, así que fuentes externas o assets remotos no cargan. El borrado confirma en dos pasos sobre el propio botón porque `confirm()` y demás diálogos nativos **bloquean el webview** entero.

## Archivos referenciados que no existen

`package.json` declara `"configuration": "./language-configuration.json"` para el lenguaje `jcl`, pero el archivo no está en el repo. `docs/estructura.md` también lista `README.md` y no existe — trata ese doc como plan, no como inventario.
