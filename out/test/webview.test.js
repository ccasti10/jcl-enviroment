"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const vm = __importStar(require("vm"));
/**
 * media/configWebView.js corre en el webview, no en Node, y no pasa por tsc.
 * Estos tests lo ejecutan sobre un DOM minimo para blindar las invariantes de
 * accesibilidad del render: cada input con su <label for>, ids unicos, nombre
 * accesible en el boton destructivo y estados vacios explicativos.
 */
// Relativo a la raiz del proyecto: mocha se ejecuta desde ahi. No se usa
// __dirname porque ts-node carga estos tests como ES module.
const SCRIPT_PATH = path.join(process.cwd(), 'media', 'configWebView.js');
const CONFIG_DEMO = {
    prefixMappings: [
        {
            sourcePrefix: 'PCRE',
            environmentTargets: { DESARROLLO: 'DCRE', TEST: 'TCRE', PRODUCCION: 'PCRE' }
        }
    ],
    completeDatasetRules: [],
    parameterRules: [],
    blockTemplates: {}
};
function makeElement(id = '') {
    return {
        id,
        className: '',
        innerHTML: '',
        textContent: '',
        value: '',
        tabIndex: 0,
        dataset: {},
        children: [],
        addEventListener: () => undefined,
        setAttribute: () => undefined,
        appendChild(child) { this.children.push(child); return child; },
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: () => null,
        focus: () => undefined,
        classList: makeClassList()
    };
}
/** Registra las clases de verdad: el buscador esconde tarjetas con .hidden. */
function makeClassList() {
    const classes = new Set();
    return {
        add: (name) => { classes.add(name); },
        remove: (name) => { classes.delete(name); },
        contains: (name) => classes.has(name),
        toggle: (name, force) => {
            const activar = force === undefined ? !classes.has(name) : force;
            if (activar) {
                classes.add(name);
            }
            else {
                classes.delete(name);
            }
            return activar;
        }
    };
}
/** Ejecuta el script del webview con la config de demo ya cargada. */
function renderWithDemoConfig(config = CONFIG_DEMO) {
    const elements = new Map();
    const getById = (id) => {
        if (!elements.has(id)) {
            elements.set(id, makeElement(id));
        }
        return elements.get(id);
    };
    const tabs = ['environments', 'prefix', 'complete', 'parameters', 'libraries', 'blocks'].map(name => {
        const element = makeElement(`tabbtn-${name}`);
        element.dataset.tab = name;
        return element;
    });
    let messageHandler = null;
    const context = {
        console,
        setTimeout,
        clearTimeout,
        document: {
            getElementById: getById,
            addEventListener: () => undefined,
            createElement: () => makeElement(),
            querySelectorAll: (selector) => (selector === '.tab' ? tabs : [])
        },
        window: {
            addEventListener: (type, handler) => {
                if (type === 'message') {
                    messageHandler = handler;
                }
            }
        },
        acquireVsCodeApi: () => ({
            postMessage: (message) => {
                if (message.type === 'ready' && messageHandler) {
                    messageHandler({ data: { type: 'load', config } });
                }
            }
        })
    };
    vm.createContext(context);
    // Igual que en el panel: primero las piezas comunes, despues el script.
    vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'media', 'panelCommon.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(SCRIPT_PATH, 'utf8'), context);
    return { getById, context };
}
describe('configWebView (render)', () => {
    it('debe asociar cada campo con un label existente', () => {
        const { getById } = renderWithDemoConfig();
        const card = getById('prefix-list').children[0].innerHTML;
        const labelFors = [...card.matchAll(/<label for="([^"]+)"/g)].map(m => m[1]);
        const controlIds = [...card.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
        assert_1.default.ok(labelFors.length >= 4, `esperaba >=4 labels, hubo ${labelFors.length}`);
        for (const target of labelFors) {
            assert_1.default.ok(controlIds.includes(target), `el label for="${target}" no apunta a ningun control`);
        }
        assert_1.default.strictEqual(new Set(controlIds).size, controlIds.length, 'los ids de los controles deben ser unicos');
    });
    it('debe etiquetar la cabecera y cada ambiente, no solo con placeholder', () => {
        const { getById } = renderWithDemoConfig();
        const card = getById('prefix-list').children[0].innerHTML;
        // "Grupo" y no "Prefijo origen": cualquier valor de la fila se convierte,
        // no solo el primero (la etiqueta anterior confundia, plan #35).
        assert_1.default.ok(/<label for="[^"]+" class="name-label">Grupo<\/label>/.test(card), 'falta el label de la cabecera');
        assert_1.default.ok(card.includes('value="PCRE"'), 'no se cargo el valor del prefijo');
        for (const environment of ['DESARROLLO', 'TEST', 'PRODUCCION']) {
            assert_1.default.ok(card.includes(`>${environment}</label>`), `falta el label del ambiente ${environment}`);
        }
    });
    it('debe dar nombre accesible propio al boton Eliminar', () => {
        const { getById } = renderWithDemoConfig();
        const card = getById('prefix-list').children[0].innerHTML;
        assert_1.default.ok(/aria-label="Eliminar [^"]+"/.test(card), 'el boton Eliminar necesita aria-label');
    });
    it('debe explicar las secciones vacias en vez de dejar un hueco', () => {
        const { getById } = renderWithDemoConfig();
        for (const listId of ['complete-list', 'parameter-list', 'library-list', 'block-list']) {
            const list = getById(listId);
            assert_1.default.strictEqual(list.children.length, 1, `${listId} debe tener estado vacio`);
            assert_1.default.strictEqual(list.children[0].className, 'empty', `${listId} debe usar .empty`);
            assert_1.default.ok(list.children[0].innerHTML.length > 60, `${listId} debe explicar para que sirve la seccion`);
        }
    });
});
/**
 * La pestana Librerias es una vista sobre el mismo blockTemplates: muestra los
 * datasets sueltos y al guardar los vuelve a convertir en lineas DD. Si generar
 * y parsear dejan de coincidir, un JOBLIB guardado reaparece en la pestana
 * Bloques sin que nadie lo note, asi que el ida y vuelta va blindado.
 */
describe('configWebView (librerias)', () => {
    const JOBLIB_SIMPLE = {
        prefixMappings: [],
        completeDatasetRules: [],
        parameterRules: [],
        blockTemplates: {
            JOBLIB: {
                PRODUCCION: [
                    '//JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR',
                    '//         DD  DSN=DB2.AAAA.LOADLIB,DISP=SHR'
                ],
                DESARROLLO: [
                    '//JOBLIB   DD  DSN=DESA.BATCH.LOADLIB,DISP=SHR'
                ]
            }
        }
    };
    it('debe generar las lineas DD con las columnas del JCL', () => {
        const { context } = renderWithDemoConfig();
        assert_1.default.strictEqual(context.buildLibraryLine('JOBLIB', 'PROD.BATCH.LOADLIB', true), '//JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR');
        assert_1.default.strictEqual(context.buildLibraryLine('JOBLIB', 'DB2.AAAA.LOADLIB', false), '//         DD  DSN=DB2.AAAA.LOADLIB,DISP=SHR');
    });
    it('debe recuperar los mismos datasets que genero', () => {
        const { context } = renderWithDemoConfig();
        const datasets = ['PROD.BATCH.LOADLIB', 'DB2.AAAA.LOADLIB', 'CEE.SCEERUN'];
        const lines = datasets.map((dataset, index) => context.buildLibraryLine('STEPLIB', dataset, index === 0));
        // Los arrays vienen del contexto vm, que es otro realm: deepStrictEqual
        // fallaria por prototipo aunque el contenido sea el mismo.
        assert_1.default.strictEqual(context.parseLibraryDatasets('STEPLIB', lines).join('|'), datasets.join('|'));
    });
    it('debe mostrar un JOBLIB simple como lista de datasets', () => {
        const { getById } = renderWithDemoConfig(JOBLIB_SIMPLE);
        const list = getById('library-list');
        assert_1.default.strictEqual(list.children.length, 1, 'el JOBLIB debe verse en Librerias');
        const card = list.children[0].innerHTML;
        assert_1.default.ok(card.includes('value="JOBLIB"'), 'falta el nombre del DD');
        assert_1.default.ok(card.includes('PROD.BATCH.LOADLIB\nDB2.AAAA.LOADLIB'), 'los datasets deben verse uno por linea, sin el JCL alrededor');
        assert_1.default.ok(!card.includes('DISP=SHR'), 'la vista simple no debe mostrar el DISP');
    });
    it('no debe duplicar el bloque en la pestana Bloques', () => {
        const { getById } = renderWithDemoConfig(JOBLIB_SIMPLE);
        const blocks = getById('block-list');
        assert_1.default.strictEqual(blocks.children.length, 1, 'Bloques debe quedar vacia');
        assert_1.default.strictEqual(blocks.children[0].className, 'empty');
    });
    it('debe dejar en Bloques lo que no calza con el formato simple', () => {
        const conDispDistinto = {
            ...JOBLIB_SIMPLE,
            blockTemplates: {
                JOBLIB: {
                    PRODUCCION: ['//JOBLIB   DD  DSN=PROD.BATCH.LOADLIB,DISP=OLD']
                }
            }
        };
        const { getById } = renderWithDemoConfig(conDispDistinto);
        assert_1.default.strictEqual(getById('library-list').children[0].className, 'empty');
        assert_1.default.strictEqual(getById('block-list').children.length, 1);
    });
    it('no debe confundir el nombre del DD con una continuacion', () => {
        const { context } = renderWithDemoConfig();
        assert_1.default.strictEqual(context.parseLibraryDatasets('JOBLIB', [
            '//STEPLIB  DD  DSN=PROD.BATCH.LOADLIB,DISP=SHR'
        ]), null, 'el nombre del bloque y el de la primera linea deben coincidir');
        assert_1.default.strictEqual(context.parseLibraryDatasets('JOBLIB', [
            '//JOBLIB   DD  DSN=A.B,DISP=SHR',
            '//JOBLIB   DD  DSN=C.D,DISP=SHR'
        ]), null, 'solo la primera linea lleva nombre');
    });
});
/**
 * El buscador esconde tarjetas con CSS en vez de dejar de dibujarlas, porque
 * collectState() arma la config leyendo el DOM: una tarjeta no dibujada se
 * perderia al guardar. Aca se fija la logica de comparacion y el contador.
 */
describe('configWebView (buscador)', () => {
    it('debe ignorar mayusculas y acentos al comparar', () => {
        const { context } = renderWithDemoConfig();
        assert_1.default.strictEqual(context.searchKey('  PARÁMETRO  '.trim()), 'parametro');
        assert_1.default.strictEqual(context.searchKey('Librería'), 'libreria');
    });
    it('debe encontrar la regla por cualquiera de sus campos', () => {
        const { context } = renderWithDemoConfig();
        const campos = ['PCRE', 'DCRE', 'TCRE'];
        assert_1.default.ok(context.matchesQuery(campos, 'dcre'), 'debe buscar en los ambientes');
        assert_1.default.ok(context.matchesQuery(campos, 'cre'), 'debe aceptar coincidencias parciales');
        assert_1.default.ok(!context.matchesQuery(campos, 'xxxx'), 'no debe inventar coincidencias');
    });
    it('debe mostrar todo cuando la busqueda esta vacia', () => {
        const { context } = renderWithDemoConfig();
        assert_1.default.ok(context.matchesQuery([], ''), 'sin texto no se filtra nada');
        assert_1.default.strictEqual(context.describeCount(80, 80, ''), '80 en total');
    });
    it('debe avisar cuando la busqueda no encuentra nada', () => {
        const { context } = renderWithDemoConfig();
        assert_1.default.strictEqual(context.describeCount(3, 80, 'prod'), '3 de 80');
        assert_1.default.strictEqual(context.describeCount(0, 80, 'zzz'), 'Ninguna de las 80 coincide');
        assert_1.default.strictEqual(context.describeCount(0, 0, ''), '', 'lista vacia no muestra contador');
    });
    it('debe esconder el buscador mientras la lista sea corta', () => {
        const { getById } = renderWithDemoConfig();
        // La config demo trae un solo prefijo.
        assert_1.default.ok(getById('prefix-toolbar').classList.contains('hidden'));
    });
    it('debe mostrar el buscador cuando la lista se hace larga', () => {
        const muchosPrefijos = {
            ...CONFIG_DEMO,
            prefixMappings: Array.from({ length: 12 }, (_unused, index) => ({
                sourcePrefix: `PRE${index}`,
                environmentTargets: { DESARROLLO: `DES${index}` }
            }))
        };
        const { getById } = renderWithDemoConfig(muchosPrefijos);
        assert_1.default.ok(!getById('prefix-toolbar').classList.contains('hidden'), 'con 12 prefijos el buscador tiene que estar visible');
        assert_1.default.strictEqual(getById('prefix-list').children.length, 12, 'se dibujan todas');
    });
});
describe('configWebView (validacion en la fila)', () => {
    const AMBIENTES = ['DESARROLLO', 'TEST', 'PRODUCCION'];
    const errores = (filas) => {
        const { context } = renderWithDemoConfig();
        // Array.from en este realm: los arrays del vm fallan en deepStrictEqual.
        return Array.from(context.validateSections(filas, AMBIENTES), (e) => `${e.section}#${e.index}:${e.env ?? 'nombre'}:${e.kind}:${e.message}`);
    };
    it('debe marcar en las dos filas un prefijo repetido', () => {
        const lista = errores({
            prefixMappings: [
                { name: 'EXPL', values: { DESARROLLO: 'DESA', TEST: 'TEST', PRODUCCION: 'EXPL' } },
                { name: 'PXPL', values: { DESARROLLO: 'DXPL', TEST: 'test', PRODUCCION: 'PXPL' } }
            ]
        });
        assert_1.default.deepStrictEqual(lista, [
            'prefixMappings#0:TEST:duplicate-prefix:también en la fila PXPL',
            'prefixMappings#1:TEST:duplicate-prefix:también en la fila EXPL'
        ]);
    });
    it('no debe marcar como repetido el nombre que coincide con un valor de su propia fila', () => {
        assert_1.default.deepStrictEqual(errores({
            prefixMappings: [{ name: 'PCRE', values: { DESARROLLO: 'DCRE', TEST: 'TCRE', PRODUCCION: 'PCRE' } }]
        }), []);
    });
    it('debe marcar un prefijo de mas de 8 caracteres o que empieza con numero', () => {
        const lista = errores({
            prefixMappings: [{ name: 'PCRE', values: { DESARROLLO: 'DESARROLLO1', TEST: '1TCR', PRODUCCION: 'PCRE' } }]
        });
        assert_1.default.strictEqual(lista.length, 2);
        assert_1.default.ok(lista.every((e) => e.includes(':format:')));
    });
    it('debe marcar la libreria cuya linea DD pasaria de la columna 71', () => {
        const largo = 'PCRE.NOMBRE.MUY.LARGO.DE.UNA.LIBRERIA.LOADLIB';
        const lista = errores({
            libraries: [{ name: 'JOBLIB', values: { DESARROLLO: 'DCRE.BATCH.LOADLIB', TEST: '', PRODUCCION: `PCRE.A\n${largo}` } }]
        });
        assert_1.default.strictEqual(lista.length, 1);
        assert_1.default.ok(lista[0].startsWith('libraries#0:PRODUCCION:format:'), lista[0]);
    });
    it('debe marcar las lineas de un bloque que pasan de la columna 71', () => {
        const lista = errores({
            blockTemplates: [{ name: 'STEPLIB', values: { DESARROLLO: `//STEPLIB  DD  DSN=A.B,DISP=SHR\n//${'X'.repeat(70)}`, TEST: '', PRODUCCION: '' } }]
        });
        assert_1.default.deepStrictEqual(lista, ['blockTemplates#0:DESARROLLO:format:la línea 2 pasa de la columna 71']);
    });
    it('debe marcar un dataset completo repetido en otra regla', () => {
        const lista = errores({
            completeDatasetRules: [
                { name: 'A', values: { DESARROLLO: 'DCRE.X', TEST: '', PRODUCCION: 'PCRE.X' } },
                { name: 'B', values: { DESARROLLO: 'DCRE.X', TEST: '', PRODUCCION: 'OTRO.Y' } }
            ]
        });
        assert_1.default.deepStrictEqual(lista, ['completeDatasetRules#1:DESARROLLO:duplicate:también en la regla A']);
    });
    it('debe ordenar los ambientes por ciclo de vida al cargar la configuracion', () => {
        const { getById } = renderWithDemoConfig();
        assert_1.default.strictEqual(getById('environments').value, 'DESARROLLO, TEST, PRODUCCION');
    });
});
describe('configWebView (precarga de ambientes)', () => {
    it('debe llenar los campos vacios o sugeridos y respetar lo que escribio el usuario', () => {
        const { context } = renderWithDemoConfig();
        const campos = [
            { env: 'DESARROLLO', value: '', suggested: false },
            { env: 'TEST', value: 'TAAA.VIEJO', suggested: true },
            { env: 'PRODUCCION', value: 'ESCRITO.A.MANO', suggested: false }
        ];
        const resultado = context.mergeSuggestion(campos, {
            DESARROLLO: 'DAAA.NW.X',
            TEST: 'TAAA.NW.X',
            PRODUCCION: 'PAAA.NW.X'
        });
        assert_1.default.strictEqual(JSON.stringify(resultado), JSON.stringify([
            { env: 'DESARROLLO', value: 'DAAA.NW.X', suggested: true },
            { env: 'TEST', value: 'TAAA.NW.X', suggested: true },
            { env: 'PRODUCCION', value: 'ESCRITO.A.MANO', suggested: false }
        ]));
    });
    it('debe vaciar las sugerencias si el nombre ya no sirve para sugerir', () => {
        const { context } = renderWithDemoConfig();
        const resultado = context.mergeSuggestion([{ env: 'TEST', value: 'TAAA.NW.X', suggested: true }], {});
        assert_1.default.strictEqual(JSON.stringify(resultado), JSON.stringify([{ env: 'TEST', value: '', suggested: false }]));
    });
});
describe('configWebView (probador en vivo)', () => {
    const salida = {
        mode: 'dataset',
        results: [
            { environment: 'DESARROLLO', text: 'DXPL.BATCH.LOADLIB', changed: true, reasons: ['prefijo PXPL'], unknownPrefixes: [], warnings: [] },
            { environment: 'PRODUCCION', text: 'PXPL.BATCH.LOADLIB', changed: false, reasons: [], unknownPrefixes: [], warnings: [] },
            { environment: 'TEST', text: 'DB2.X', changed: false, reasons: [], unknownPrefixes: ['DB2'], warnings: [] }
        ]
    };
    it('debe mostrar cada ambiente con su color, lo que cambia marcado y la regla', () => {
        const { context } = renderWithDemoConfig();
        const html = context.renderTryResults(salida, 'PXPL.BATCH.LOADLIB');
        assert_1.default.ok(/try-row env-dev[\s\S]*?<pre class="try-text"><mark>DXPL<\/mark>\.BATCH\.LOADLIB<\/pre>[\s\S]*?prefijo PXPL/.test(html), html);
        assert_1.default.ok(/try-row env-prod[\s\S]*?sin cambios/.test(html));
        assert_1.default.ok(html.includes('prefijo DB2 sin configurar'));
    });
    it('no debe dibujar nada sin resultados', () => {
        const { context } = renderWithDemoConfig();
        assert_1.default.strictEqual(context.renderTryResults({ mode: 'dataset', results: [] }, ''), '');
    });
});
describe('configWebView (prefijos ignorados)', () => {
    it('debe cargar los prefijos ignorados y volver a guardarlos', () => {
        const { context, getById } = renderWithDemoConfig({ ...CONFIG_DEMO, ignoredPrefixes: ['DB2', 'SYS1'] });
        assert_1.default.strictEqual(getById('ignored-prefixes').value, 'DB2, SYS1', 'deben verse en el panel');
        const estado = context.normalize({ ...CONFIG_DEMO, ignoredPrefixes: ['DB2', 'SYS1'] });
        const guardado = context.buildConfig(estado);
        assert_1.default.strictEqual(JSON.stringify(guardado.ignoredPrefixes), JSON.stringify(['DB2', 'SYS1']));
    });
    it('no debe agregar el campo al JSON si no hay prefijos ignorados', () => {
        const { context } = renderWithDemoConfig();
        const guardado = context.buildConfig(context.normalize(CONFIG_DEMO));
        assert_1.default.ok(!('ignoredPrefixes' in guardado));
    });
});
/**
 * Un prefijo en dos tarjetas hace que el motor use la primera sin avisar. Al
 * guardar, el panel pregunta cual se queda y nunca guarda los dos.
 */
describe('configWebView (prefijos repetidos)', () => {
    const tarjetas = () => [
        { sourcePrefix: 'PCRE', targets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE', TEST: 'TCRE' } },
        { sourcePrefix: 'XCRE', targets: { DESARROLLO: 'DXCR', PRODUCCION: 'XCRE', TEST: 'tcre ' } }
    ];
    // Los objetos vienen de otro realm (vm): se comparan como JSON.
    const json = (value) => JSON.stringify(value);
    it('debe encontrar el prefijo repetido sin distinguir mayusculas ni espacios', () => {
        const { context } = renderWithDemoConfig();
        const conflicto = context.findPrefixDuplicate(tarjetas());
        assert_1.default.ok(conflicto, 'debia detectar TCRE repetido');
        assert_1.default.strictEqual(conflicto.value, 'TCRE');
        assert_1.default.strictEqual(conflicto.earlier, 0);
        assert_1.default.strictEqual(conflicto.later, 1);
    });
    it('no debe ver conflicto cuando cada prefijo esta en una sola tarjeta', () => {
        const { context } = renderWithDemoConfig();
        const sinRepetir = tarjetas();
        sinRepetir[1].targets.TEST = 'TXCR';
        assert_1.default.strictEqual(context.findPrefixDuplicate(sinRepetir), null);
    });
    it('no debe ver conflicto cuando el valor se repite dentro de la misma tarjeta', () => {
        const { context } = renderWithDemoConfig();
        // TEST y DESARROLLO comparten prefijo: es una sola regla, no dos.
        const misma = [{ sourcePrefix: 'PCRE', targets: { DESARROLLO: 'DCRE', TEST: 'DCRE', PRODUCCION: 'PCRE' } }];
        assert_1.default.strictEqual(context.findPrefixDuplicate(misma), null);
    });
    it('al sobrescribir debe quitar el valor solo de la tarjeta anterior', () => {
        const { context } = renderWithDemoConfig();
        const lista = tarjetas();
        const resultado = context.resolvePrefixDuplicate(lista, context.findPrefixDuplicate(lista), true);
        assert_1.default.strictEqual(json(resultado[0].targets), json({ DESARROLLO: 'DCRE', PRODUCCION: 'PCRE' }));
        assert_1.default.strictEqual(resultado[1].targets.TEST, 'tcre ');
        assert_1.default.strictEqual(context.findPrefixDuplicate(resultado), null, 'no deben quedar dos');
    });
    it('al no sobrescribir debe quitar el valor solo de la tarjeta nueva', () => {
        const { context } = renderWithDemoConfig();
        const lista = tarjetas();
        const resultado = context.resolvePrefixDuplicate(lista, context.findPrefixDuplicate(lista), false);
        assert_1.default.strictEqual(resultado[0].targets.TEST, 'TCRE');
        assert_1.default.strictEqual(json(resultado[1].targets), json({ DESARROLLO: 'DXCR', PRODUCCION: 'XCRE' }));
        assert_1.default.strictEqual(context.findPrefixDuplicate(resultado), null, 'no deben quedar dos');
    });
    it('debe eliminar la tarjeta que se queda sin valores', () => {
        const { context } = renderWithDemoConfig();
        // La misma tarjeta cargada dos veces.
        const repetida = [tarjetas()[0], tarjetas()[0]];
        let lista = repetida;
        let conflicto;
        while ((conflicto = context.findPrefixDuplicate(lista))) {
            lista = context.resolvePrefixDuplicate(lista, conflicto, true);
        }
        assert_1.default.strictEqual(lista.length, 1, 'debe quedar una sola tarjeta');
        assert_1.default.strictEqual(json(lista[0].targets), json(tarjetas()[0].targets));
    });
    it('debe renombrar la tarjeta que pierde el valor que usaba como nombre', () => {
        const { context } = renderWithDemoConfig();
        const lista = [
            { sourcePrefix: 'PCRE', targets: { DESARROLLO: 'DCRE', PRODUCCION: 'PCRE' } },
            { sourcePrefix: 'PCRE', targets: { DESARROLLO: 'DNUE', PRODUCCION: 'PCRE' } }
        ];
        const resultado = context.resolvePrefixDuplicate(lista, context.findPrefixDuplicate(lista), true);
        assert_1.default.strictEqual(resultado[0].sourcePrefix, 'DCRE');
        assert_1.default.strictEqual(json(resultado[0].targets), json({ DESARROLLO: 'DCRE' }));
        assert_1.default.strictEqual(resultado[1].sourcePrefix, 'PCRE');
    });
    it('debe explicar en el aviso donde esta repetido y que hace cada opcion', () => {
        const { context } = renderWithDemoConfig();
        const lista = tarjetas();
        const texto = context.describeDuplicate(lista, context.findPrefixDuplicate(lista));
        assert_1.default.ok(texto.includes('TCRE'), texto);
        assert_1.default.ok(texto.includes('"PCRE"') && texto.includes('"XCRE"'), texto);
        assert_1.default.ok(texto.includes('TEST'), texto);
    });
});
//# sourceMappingURL=webview.test.js.map