# JCL Environment Switcher

Extensión de VS Code para cambiar las referencias para los distintos ambientes de
trabajo —DESARROLLO, TEST, PRODUCCION— dentro de un JCL de mainframe, sin buscar y
reemplazar a mano.

Abre un JCL, elige el ambiente destino y la extensión reescribe los `DSN=`, los
bloques `JOBLIB`/`STEPLIB` y los parámetros como `CLASS=` entre otros, respetando
las columnas y sin tocar nada que no corresponda.

## Evitar errores involuntarios

Pasar un JCL de Producción a desarrollo o viceversa es cambiar decenas de nombres
de datasets siguiendo convenciones que cada ambiente define a su manera. Hacerlo a
mano es lento y se presta a errores silenciosos: un prefijo que queda mal escrito
o mal ambientado apunta a otro ambiente y provoca errores en producción.

Esta extensión no trae ninguna regla escrita en el código. Todas las convenciones
de prefijos, nombres completos, librerías, parámetros salen de un archivo de
configuración que cada equipo escribe según sus propias normas.

## Reglas que nunca se rompen

El JCL es sensible a la posición, y hay partes del archivo que no se pueden tocar:

- **Los comentarios quedan intactos.** Cualquier línea que empiece con `//*` no se
  modifica jamás, aunque contenga un dataset que coincida con una regla.
- **Los datos en línea quedan intactos.** Todo lo que va entre un `//SYSIN DD *` y
  el `/*` de la columna 1 es data de entrada, no código, y no se altera. La única
  excepción son los datasets que nombran los comandos de IDCAMS (`DELETE`,
  `ALTER`, `DEFINE ... NAME(...)`) y el `DELETE` o `LIB(...)` de TSO en `SYSTSIN`,
  porque también cambian de un ambiente a otro.
- **Las columnas se preservan.** Las sustituciones no agregan ni quitan espacios
  que descoloquen el resto de la línea.

Estas protecciones viven en un solo lugar (`core/jclParser.ts`), así que el
detector y el motor de reemplazo no pueden saltárselas por accidente.

## Uso

La barra de estado, abajo a la derecha, muestra el ambiente detectado en el
archivo abierto:

```
$(server-environment) JCL: PRODUCCION
```

Al hacer clic se elige el ambiente destino. Si el archivo mezcla señales de varios
ambientes, la barra muestra `JCL: Mixto` y no deja cambiar nada hasta que se
resuelva la ambigüedad a mano: es preferible detenerse antes que reescribir mal.

Comandos disponibles en la paleta (`Ctrl+Shift+P` / `Cmd+Shift+P`):

| Comando | Para qué sirve |
|---|---|
| `JCL Switcher: Cambiar a...` | Aplica un ambiente al archivo abierto |
| `JCL Switcher: Marcar ambiente actual como...` | Fuerza la detección cuando es ambigua |
| `JCL Switcher: Restaurar JCL original` | Deshace los cambios de la extensión |
| `JCL Switcher: Configurar Ambientes (Visual)` | Abre el panel de configuración |
| `JCL Switcher: Editar Configuración (JSON)` | Abre el archivo de configuración |
| `JCL Switcher: Analizar JCL (prefijos, datasets y parámetros sin configurar)` | Junta en un panel lo que falta configurar |
| `JCL Switcher: Agregar prefijo a la configuración…` | Agrega un prefijo subrayado a las reglas |
| `JCL Switcher: Ignorar siempre este prefijo` | Marca un prefijo igual en todos los ambientes |

### Si algo sale mal

`Restaurar JCL original` funciona en dos capas: primero intenta deshacer la
edición y verifica que el texto haya quedado igual al original; si eso no alcanza
—por ejemplo, porque el archivo ya se cerró— recurre a un respaldo `.jcl.bak` que
se escribe antes del primer cambio. Si el respaldo no se puede crear, la extensión
no toca el archivo.

## Configuración

Las reglas se guardan en un archivo `jcl-environments.json` en el workspace. Se
puede editar de dos formas: con el panel visual (`JCL Switcher: Configurar
Ambientes`) o a mano, con autocompletado y validación provistos por el esquema
incluido.

Los ambientes no son una lista fija: sus nombres salen de las claves que uses en la
configuración. Si tu instalación tiene `CERT` o `PREPROD`, alcanza con nombrarlos.

### Prefijos

Reemplaza el primer segmento del nombre del dataset.

```json
{
  "prefixMappings": [
    {
      "sourcePrefix": "PROD",
      "environmentTargets": {
        "DESARROLLO": "DESA",
        "TEST": "TEST",
        "PRODUCCION": "PROD"
      }
    }
  ]
}
```

`DSN=PROD.BATCH.LOADLIB` pasa a `DSN=DESA.BATCH.LOADLIB`.

### Datasets completos

Para los casos en que el nombre cambia entero, no solo el prefijo. Tienen
prioridad sobre los prefijos.

```json
{
  "completeDatasetRules": [
    {
      "name": "Datasets de NW",
      "environments": {
        "PRODUCCION": "PXXX.NW.EJEMPLO",
        "DESARROLLO": "DXXX.WWW.NW.EJEMPLO"
      }
    }
  ]
}
```

### Librerías

Las concatenaciones de `JOBLIB` o `STEPLIB`. En el panel visual solo se escriben
los nombres de los datasets, uno por línea, y las líneas `DD` se arman con el
formato y las columnas correctas. Cada ambiente puede tener una cantidad distinta
de librerías.

```json
{
  "blockTemplates": {
    "JOBLIB": {
      "PRODUCCION": [
        "//JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR",
        "//         DD  DSN=DB2.AAAA.LOADLIB,DISP=SHR"
      ],
      "DESARROLLO": [
        "//JOBLIB   DD  DSN=DESA.BATCH.LOADLIB,DISP=SHR"
      ]
    }
  }
}
```

Un bloque que no siga ese formato `DISP=SHR` se edita en la pestaña **Bloques**,
línea por línea, y se copia tal cual.

### Parámetros

Para lo que no es un dataset.

```json
{
  "parameterRules": [
    {
      "parameter": "CLASS",
      "values": { "PRODUCCION": "A", "DESARROLLO": "D", "TEST": "D" }
    }
  ]
}
```

### Probar las reglas

Al pie del panel de configuración está el **probador**: escribe un dataset
(`PXPL.BATCH.LOADLIB`) o pega líneas de JCL (un `JOBLIB`, un paso con su `SYSIN`)
y verás al instante en qué se convierte en cada ambiente, qué regla lo cambió y
qué prefijos faltan configurar. Usa las reglas que tienes en pantalla, aunque
todavía no las hayas guardado.

### Dónde se busca la configuración

Por defecto, si hay varios `jcl-environments.json` en el workspace, se usa el más
cercano a la raíz; se descartan las carpetas ocultas y `node_modules`. Se puede
fijar una ruta con el ajuste `jclSwitcher.configFilePath`, absoluta o relativa a
la primera carpeta del workspace. El archivo se vigila: al guardarlo, la extensión
recarga las reglas sin reiniciar nada.

### Analizar un JCL

`JCL Switcher: Analizar JCL` (paleta o clic derecho en el editor) revisa el JCL
abierto y junta en un panel todo lo que depende del ambiente y todavía no tiene
regla:

- **Librerías (`JOBLIB` / `STEPLIB`) sin plantilla**: se cambian como bloque
  entero, porque cada ambiente puede tener otras librerías u otra cantidad. El
  panel sugiere la lista de cada ambiente (un dataset por línea, editable) y la
  guarda como librería. Sus datasets no se ofrecen además como prefijos sueltos.
  Un `STEPLIB` que cambia de un paso a otro no se ofrece: una plantilla se aplica
  a todos los bloques con ese nombre.
- **Prefijos sin configurar**, con su valor en cada ambiente ya sugerido, o la
  opción de ignorarlos si no se parecen a ninguna regla (librerías del sistema).
- **Datasets que cambian por dentro**: los que llevan en el medio un valor de
  ambiente, como el `DB2P` de `DB2.DB2P.RUNLIB.LOAD` cuando `SYSTEM` vale `DB2P`
  en producción. Se guardan como dataset completo.
- **Parámetros sin regla** (`MSGCLASS`, `PLAN`, `SYSTEM`...). Vienen sin marcar:
  la extensión no puede saber si en tu instalación cambian entre ambientes.

Marcas lo que quieres, corriges los valores si hace falta y guardas todo de una
vez. Los números de línea llevan al lugar del JCL.

### Prefijos que no detecta

Los prefijos que no coinciden con ninguna regla no se tocan, y al cambiar de
ambiente se avisan con un botón **Analizar JCL**. Al abrir un JCL no se marca
nada: las marcas aparecen solo al analizarlo (**subrayado** en el JCL y en el
panel **Problemas**), se actualizan mientras editas y desaparecen al cerrar el
panel de análisis.

Sobre un prefijo marcado, la bombilla o el **clic derecho** ofrecen:

- **Agregar prefijo a la configuración**: pide su valor en cada ambiente, uno por
  uno, ya sugerido según tus reglas (si `PCRE` pasa a `DCRE`, sugiere que `PXPL`
  pase a `DXPL`). Enter acepta y Esc cancela. Si el valor ya está en otra regla,
  pregunta si sobrescribir.
- **Ignorar siempre este prefijo**: para librerías que son iguales en todos los
  ambientes, como `SYS1` o `DB2`. Se guardan en `ignoredPrefixes` y se pueden
  quitar desde el panel, pestaña Prefijos.

```json
{
  "ignoredPrefixes": ["SYS1", "DB2"]
}
```

## Licencia

MIT. Ver [LICENSE](LICENSE).
