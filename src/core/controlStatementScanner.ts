/**
 * Ubica los datasets que nombra un comando de control de IDCAMS (SYSIN), de TSO
 * (SYSTSIN) o de FTP (INPUT). La sintaxis es la misma en los tres:
 *
 *   DELETE PROD.A.B PURGE            dataset suelto
 *   DELETE 'PROD.A.B'                entre comillas
 *   DELETE (PROD.A.B 'PROD.C.D')     lista
 *   PUT 'PROD.A.B' REMOTO.TXT        en FTP el dataset es el primer operando
 *   DELETE -                         el dataset sigue en la linea de abajo:
 *          PROD.A.B                  '-' o '+' al final continua el comando
 *   IF LASTCC = 0 THEN DELETE X      el comando puede venir despues de THEN/ELSE/DO
 *
 * Solo el primer operando del verbo es el dataset; lo que viene despues
 * (PURGE, NONVSAM, el nombre remoto de un PUT, ...) son opciones. Lo que esta
 * entre /* y *\/ es comentario.
 *
 * Cuales verbos nombran un dataset depende del programa del paso: se pasa por
 * el constructor, asi que IDCAMS/TSO y FTP no se pisan entre si.
 *
 * El scanner guarda estado entre lineas, asi que se usa una instancia nueva por
 * bloque de data en linea y se le pasan las lineas en orden.
 */

export interface DatasetSpan {
    /** Posicion del primer caracter del dataset en la linea. */
    start: number;
    /** Posicion siguiente al ultimo caracter (sin comillas ni miembro). */
    end: number;
}

type TokenKind = 'word' | 'quoted' | 'open' | 'close' | 'other';

interface Token {
    kind: TokenKind;
    text: string;
    /** Dataset que contiene el token, si parece uno. */
    dataset?: DatasetSpan;
}

/** Los de IDCAMS y TSO. Default del scanner. */
export const CONTROL_VERBS = new Set(['DELETE', 'DEL', 'ALTER']);

/**
 * Los de FTP. El segundo operando de un PUT o un GET es un nombre remoto, no un
 * dataset, asi que solo se toma el primero.
 */
export const FTP_VERBS = new Set(['PUT', 'GET', 'DELETE', 'DEL']);

const COMMAND_INTRODUCERS = new Set(['THEN', 'ELSE', 'DO']);

const IDCAMS_COMMANDS = new Set([
    'ALTER', 'BLDINDEX', 'BIX', 'CANCEL', 'DEFINE', 'DEF', 'DELETE', 'DEL',
    'DIAGNOSE', 'DO', 'ELSE', 'END', 'EXAMINE', 'EXPORT', 'IF', 'IMPORT',
    'LISTCAT', 'LISTC', 'PARM', 'PRINT', 'REPRO', 'SET', 'VERIFY'
]);

const DATASET_NAME = /^[A-Za-z0-9@#$][A-Za-z0-9@#$.\-]*/;

// Un nombre puede llevar pegado su miembro o generacion: PROD.A.B(MIEMBRO).
const TOKEN_REGEX = /'([^']*)'|([A-Za-z0-9@#$][A-Za-z0-9@#$.\-]*)(\([^()\s]*\))?|\(|\)|\S/g;

export class ControlStatementScanner {
    private pending: 'none' | 'entry' | 'list' = 'none';
    private continued = false;
    private inComment = false;
    private previousWord: string | undefined;

    public constructor(private readonly verbs: ReadonlySet<string> = CONTROL_VERBS) {}

    /**
     * Devuelve las posiciones de los datasets que nombran los verbos en esta
     * linea.
     */
    public scanLine(line: string): DatasetSpan[] {
        const { tokens, inComment } = tokenize(line, this.inComment);
        this.inComment = inComment;

        if (!this.continued) {
            this.pending = 'none';
            this.previousWord = undefined;
        }

        const last = tokens[tokens.length - 1];
        const continues = last?.kind === 'other' && (last.text === '-' || last.text === '+');
        const body = continues ? tokens.slice(0, -1) : tokens;
        const spans: DatasetSpan[] = [];

        for (const token of body) {
            if (this.pending === 'none') {
                const canStartCommand =
                    this.previousWord === undefined || COMMAND_INTRODUCERS.has(this.previousWord);

                if (canStartCommand && token.kind === 'word' && this.verbs.has(token.text.toUpperCase())) {
                    this.pending = 'entry';
                }
            } else if (this.pending === 'entry') {
                if (token.kind === 'open') {
                    this.pending = 'list';
                } else {
                    if (token.dataset) {
                        spans.push(token.dataset);
                    }

                    this.pending = 'none';
                }
            } else if (token.kind === 'close') {
                this.pending = 'none';
            } else if (token.dataset) {
                spans.push(token.dataset);
            }

            this.previousWord = token.kind === 'word' ? token.text.toUpperCase() : '';
        }

        this.continued = continues;
        return spans;
    }
}

/**
 * true si un SYSIN parece de IDCAMS: cada comando arranca con un verbo de
 * IDCAMS. Sirve para los steps que llaman a un PROC, donde el PGM= no se ve.
 */
export function looksLikeIdcams(lines: string[]): boolean {
    let inComment = false;
    let continued = false;
    let commands = 0;

    for (const line of lines) {
        const result = tokenize(line, inComment);
        inComment = result.inComment;

        const tokens = result.tokens;

        if (tokens.length === 0) {
            continue;
        }

        if (!continued) {
            const first = tokens[0];

            if (first.kind !== 'word' || !IDCAMS_COMMANDS.has(first.text.toUpperCase())) {
                return false;
            }

            commands++;
        }

        const last = tokens[tokens.length - 1];
        continued = last.kind === 'other' && (last.text === '-' || last.text === '+');
    }

    return commands > 0;
}

function tokenize(line: string, startsInComment: boolean): { tokens: Token[]; inComment: boolean } {
    const tokens: Token[] = [];
    let inComment = startsInComment;
    let position = 0;

    while (position < line.length) {
        if (inComment) {
            const close = line.indexOf('*/', position);

            if (close === -1) {
                return { tokens, inComment: true };
            }

            inComment = false;
            position = close + 2;
            continue;
        }

        const open = line.indexOf('/*', position);
        const end = open === -1 ? line.length : open;

        tokens.push(...tokenizeSegment(line, position, end));

        if (open === -1) {
            break;
        }

        inComment = true;
        position = open + 2;
    }

    return { tokens, inComment };
}

function tokenizeSegment(line: string, start: number, end: number): Token[] {
    const tokens: Token[] = [];
    const segment = line.slice(start, end);

    TOKEN_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = TOKEN_REGEX.exec(segment)) !== null) {
        const index = start + match.index;
        const text = match[0];

        if (match[1] !== undefined) {
            const name = DATASET_NAME.exec(match[1]);

            tokens.push({
                kind: 'quoted',
                text,
                dataset: name ? { start: index + 1, end: index + 1 + name[0].length } : undefined
            });
        } else if (match[2] !== undefined) {
            tokens.push({
                kind: 'word',
                text: match[2],
                dataset: { start: index, end: index + match[2].length }
            });
        } else if (text === '(') {
            tokens.push({ kind: 'open', text });
        } else if (text === ')') {
            tokens.push({ kind: 'close', text });
        } else {
            tokens.push({ kind: 'other', text });
        }
    }

    return tokens;
}
