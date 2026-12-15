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
const environmentOrder_1 = require("../core/environmentOrder");
/** media/panelCommon.js corre en los paneles; se ejecuta con vm para probarlo. */
function panelCommon() {
    const context = {};
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'media', 'panelCommon.js'), 'utf8'), context);
    return context;
}
const NOMBRES = ['PRODUCCION', 'TEST', 'DESARROLLO', 'PREPROD', 'Producción', 'qa', 'DEV', 'CERT', 'SANDBOX', 'PRD', 'DESA'];
describe('environmentOrder', () => {
    it('debe ordenar los ambientes por ciclo de vida, no alfabeticamente', () => {
        assert_1.default.deepStrictEqual((0, environmentOrder_1.orderEnvironments)(['DESARROLLO', 'PRODUCCION', 'TEST']), ['DESARROLLO', 'TEST', 'PRODUCCION']);
        assert_1.default.deepStrictEqual((0, environmentOrder_1.orderEnvironments)(['PROD', 'PREPROD', 'QA', 'DEV']), ['DEV', 'QA', 'PREPROD', 'PROD']);
    });
    it('debe dejar los nombres que no reconoce entre test y preproduccion, en su orden', () => {
        assert_1.default.deepStrictEqual((0, environmentOrder_1.orderEnvironments)(['PROD', 'ZETA', 'ALFA', 'DEV']), ['DEV', 'ZETA', 'ALFA', 'PROD']);
    });
    it('debe reconocer acentos y minusculas', () => {
        assert_1.default.strictEqual((0, environmentOrder_1.environmentRole)('Producción'), 'prod');
        assert_1.default.strictEqual((0, environmentOrder_1.environmentRole)('desarrollo'), 'dev');
    });
    it('debe dar lo mismo en el motor y en los paneles', () => {
        const panel = panelCommon();
        for (const nombre of NOMBRES) {
            assert_1.default.strictEqual(panel.environmentRole(nombre), (0, environmentOrder_1.environmentRole)(nombre), nombre);
        }
        assert_1.default.strictEqual(panel.orderEnvironments(NOMBRES).join('|'), (0, environmentOrder_1.orderEnvironments)(NOMBRES).join('|'));
    });
});
describe('panelCommon (diferencias)', () => {
    it('debe marcar el calificador entero que cambia, no solo la letra', () => {
        const panel = panelCommon();
        const rango = (valor, otros) => JSON.stringify(panel.diffRange(valor, otros));
        assert_1.default.strictEqual(rango('DXPL', ['PXPL']), '[0,4]');
        assert_1.default.strictEqual(rango('DXPL.BATCH.LOADLIB', ['PXPL.BATCH.LOADLIB']), '[0,4]');
        assert_1.default.strictEqual(rango('DB2.DB2D.RUNLIB.LOAD', ['DB2.DB2P.RUNLIB.LOAD']), '[4,8]');
        assert_1.default.strictEqual(rango('DCRE.FTD1.NW.PROCESO', ['PCRE.NW.PROCESO', 'TCRE.NW.PROCESO']), '[0,9]');
        assert_1.default.strictEqual(rango('IGUAL', ['IGUAL']), 'null');
        assert_1.default.strictEqual(rango('SOLO', []), 'null');
    });
    it('debe armar el espejo linea por linea y escapar el texto', () => {
        const panel = panelCommon();
        const valor = 'DB2.SDSNLOAD\nDXPL.A<B';
        const espejo = panel.diffMirrorHtml(valor, panel.othersByLine(valor, ['DB2.SDSNLOAD\nPXPL.A<B']));
        assert_1.default.strictEqual(espejo, 'DB2.SDSNLOAD\n<mark>DXPL</mark>.A&lt;B');
    });
    it('debe marcar entera una linea que no existe en el otro ambiente', () => {
        const panel = panelCommon();
        const valor = 'A.B\nNUEVA.LIB';
        const espejo = panel.diffMirrorHtml(valor, panel.othersByLine(valor, ['A.B']));
        assert_1.default.strictEqual(espejo, 'A.B\nNUEVA.LIB', 'sin nada con que comparar no se marca');
    });
});
//# sourceMappingURL=environmentOrder.test.js.map