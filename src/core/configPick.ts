import * as path from 'path';

/**
 * Cuál jcl-environments.json usar cuando el workspace tiene varios.
 *
 * VS Code no garantiza el orden de findFiles, y tomar "el primero" llegó a
 * cargar una copia vieja de una carpeta oculta (.claude/worktrees/...): el
 * panel mostraba una sola regla y parecía que se habían perdido las demás.
 *
 * Regla: se descartan las carpetas ocultas (.git, .claude, .vscode...) y
 * node_modules; de lo que queda gana el más cercano a la raíz del workspace y,
 * a igual profundidad, el primero en orden alfabético. Siempre el mismo.
 */
export interface ConfigPick {
    chosen?: string;
    /** Los otros archivos encontrados, para avisar que se ignoraron. */
    ignored: string[];
}

function segments(relativePath: string): string[] {
    return relativePath.split(/[\\/]+/).filter(Boolean);
}

function isHiddenOrVendor(relativePath: string): boolean {
    // Solo las carpetas: el archivo en sí no empieza con punto.
    return segments(relativePath).slice(0, -1).some(part => part.startsWith('.') || part === 'node_modules');
}

export function pickConfigFile(absolutePaths: string[], workspaceRoot: string | undefined): ConfigPick {
    const candidates = absolutePaths.map(absolute => ({
        absolute,
        relative: workspaceRoot ? path.relative(workspaceRoot, absolute) : absolute
    }));

    const visible = candidates
        .filter(candidate => !isHiddenOrVendor(candidate.relative))
        .sort((a, b) =>
            segments(a.relative).length - segments(b.relative).length ||
            a.relative.localeCompare(b.relative)
        );

    const chosen = visible[0]?.absolute;

    return {
        chosen,
        ignored: candidates.map(candidate => candidate.absolute).filter(absolute => absolute !== chosen)
    };
}
