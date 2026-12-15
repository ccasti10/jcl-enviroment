"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const configPick_1 = require("../core/configPick");
const RAIZ = '/proyecto';
describe('configPick (que jcl-environments.json usar)', () => {
    it('debe ignorar las copias dentro de carpetas ocultas, como .claude/worktrees', () => {
        const r = (0, configPick_1.pickConfigFile)([
            '/proyecto/.claude/worktrees/buscador/ejemplos/jcl-environments.json',
            '/proyecto/ejemplos/jcl-environments.json',
            '/proyecto/.claude/worktrees/readme/ejemplos/jcl-environments.json'
        ], RAIZ);
        assert_1.default.strictEqual(r.chosen, '/proyecto/ejemplos/jcl-environments.json');
        assert_1.default.strictEqual(r.ignored.length, 2);
    });
    it('debe preferir el mas cercano a la raiz, y siempre el mismo', () => {
        const archivos = [
            '/proyecto/b/jcl-environments.json',
            '/proyecto/jcl-environments.json',
            '/proyecto/a/jcl-environments.json'
        ];
        assert_1.default.strictEqual((0, configPick_1.pickConfigFile)(archivos, RAIZ).chosen, '/proyecto/jcl-environments.json');
        assert_1.default.strictEqual((0, configPick_1.pickConfigFile)(['/proyecto/b/jcl-environments.json', '/proyecto/a/jcl-environments.json'], RAIZ).chosen, '/proyecto/a/jcl-environments.json', 'a igual profundidad, orden alfabetico');
    });
    it('debe ignorar node_modules', () => {
        const r = (0, configPick_1.pickConfigFile)(['/proyecto/node_modules/x/jcl-environments.json'], RAIZ);
        assert_1.default.strictEqual(r.chosen, undefined);
    });
    it('no debe elegir nada si no hay archivos', () => {
        assert_1.default.deepStrictEqual((0, configPick_1.pickConfigFile)([], RAIZ), { chosen: undefined, ignored: [] });
    });
});
//# sourceMappingURL=configPick.test.js.map