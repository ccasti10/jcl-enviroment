import assert from 'assert';
import { pickConfigFile } from '../core/configPick';

const RAIZ = '/proyecto';

describe('configPick (que jcl-environments.json usar)', () => {
    it('debe ignorar las copias dentro de carpetas ocultas, como .claude/worktrees', () => {
        const r = pickConfigFile([
            '/proyecto/.claude/worktrees/buscador/ejemplos/jcl-environments.json',
            '/proyecto/ejemplos/jcl-environments.json',
            '/proyecto/.claude/worktrees/readme/ejemplos/jcl-environments.json'
        ], RAIZ);

        assert.strictEqual(r.chosen, '/proyecto/ejemplos/jcl-environments.json');
        assert.strictEqual(r.ignored.length, 2);
    });

    it('debe preferir el mas cercano a la raiz, y siempre el mismo', () => {
        const archivos = [
            '/proyecto/b/jcl-environments.json',
            '/proyecto/jcl-environments.json',
            '/proyecto/a/jcl-environments.json'
        ];

        assert.strictEqual(pickConfigFile(archivos, RAIZ).chosen, '/proyecto/jcl-environments.json');
        assert.strictEqual(
            pickConfigFile(['/proyecto/b/jcl-environments.json', '/proyecto/a/jcl-environments.json'], RAIZ).chosen,
            '/proyecto/a/jcl-environments.json',
            'a igual profundidad, orden alfabetico'
        );
    });

    it('debe ignorar node_modules', () => {
        const r = pickConfigFile(['/proyecto/node_modules/x/jcl-environments.json'], RAIZ);

        assert.strictEqual(r.chosen, undefined);
    });

    it('no debe elegir nada si no hay archivos', () => {
        assert.deepStrictEqual(pickConfigFile([], RAIZ), { chosen: undefined, ignored: [] });
    });
});
