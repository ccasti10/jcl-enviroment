import { JclEnvironmentsConfig } from './config.types';
import { ReplacementEngine } from './replacementEngine';

/**
 * Probador en vivo del panel de configuración: muestra en qué se convierte un
 * dataset o un trozo de JCL en cada ambiente, con las reglas que tiene el panel
 * en pantalla (aunque todavía no estén guardadas).
 *
 * Usa el mismo motor que el cambio de ambiente, así que lo que se ve es lo
 * que va a pasar. No depende de VS Code.
 */

export interface TryResult {
    environment: string;
    text: string;
    changed: boolean;
    /** Reglas que cambiaron algo, legibles ("prefijo PXPL", "bloque JOBLIB"). */
    reasons: string[];
    unknownPrefixes: string[];
    warnings: string[];
}

export interface TryOutput {
    /** 'dataset' si se escribieron nombres sueltos; 'jcl' si son líneas de JCL. */
    mode: 'dataset' | 'jcl';
    results: TryResult[];
}

/** Nombres de dataset sueltos, con o sin DSN= adelante (sin las // del JCL). */
const DATASET_LINE = /^(DSN\s*=\s*)?'?[A-Za-z0-9@#$&][A-Za-z0-9@#$.\-&]*'?$/i;
const WRAP = '//X DD DSN=';

/** 'prefijo "PXPL"' → 'prefijo PXPL': en el panel las comillas sobran. */
function readable(label: string): string {
    return label.replace(/"([^"]*)"/g, '$1');
}

export function tryRules(config: JclEnvironmentsConfig, input: string, environments: string[]): TryOutput {
    const text = String(input ?? '').replace(/\r\n/g, '\n');
    const lines = text.split('\n');
    const content = lines.filter(line => line.trim().length > 0);

    if (content.length === 0) {
        return { mode: 'dataset', results: [] };
    }

    // Nombres sueltos: se envuelven en una DD para pasar por el motor y se
    // desenvuelven después, conservando lo que se escribió (con o sin DSN=).
    const datasetMode = content.every(line => !line.trimStart().startsWith('//') && DATASET_LINE.test(line.trim()));
    const engine = new ReplacementEngine(config);

    const results = environments.map(environment => {
        let converted: string;
        let reasons: string[];
        let unknownPrefixes: string[];
        let warnings: string[];

        if (datasetMode) {
            const perLine = lines.map(line => {
                const match = /^(\s*)(DSN\s*=\s*)?(.*?)(\s*)$/i.exec(line)!;

                if (!match[3]) {
                    return { text: line, result: undefined };
                }

                const result = engine.applyEnvironmentToText(WRAP + match[3], environment);
                return {
                    text: match[1] + (match[2] ?? '') + result.text.slice(WRAP.length) + match[4],
                    result
                };
            });

            converted = perLine.map(entry => entry.text).join('\n');
            const all = perLine.map(entry => entry.result).filter((result): result is NonNullable<typeof result> => Boolean(result));
            reasons = [...new Set(all.flatMap(result => result.replacements > 0 ? result.usedRules : []))];
            unknownPrefixes = [...new Set(all.flatMap(result => result.unknownPrefixes))];
            warnings = [...new Set(all.flatMap(result => result.warnings))];
        } else {
            const result = engine.applyEnvironmentToText(text, environment);
            converted = result.text;
            reasons = result.replacements > 0 ? result.usedRules : [];
            unknownPrefixes = result.unknownPrefixes;
            warnings = result.warnings;
        }

        const changed = converted !== text;

        return {
            environment,
            text: converted,
            changed,
            reasons: changed ? reasons.map(readable) : [],
            unknownPrefixes,
            warnings
        };
    });

    return { mode: datasetMode ? 'dataset' : 'jcl', results };
}
