import { JclEnvironmentsConfig, PrefixMapping } from './config.types';
import { JclParser } from './jclParser';
import { ReplacementEngine } from './replacementEngine';
import { EnvironmentDetector } from './environmentDetector';
import { JclLineType, ParsedLine } from './types';
import {
    addIgnoredPrefix,
    applyPrefixMapping,
    extractPrefix,
    findPrefixConflicts,
    normalizePrefix,
    PrefixConflict,
    suggestPrefix
} from './prefixConfig';

/**
 * Escáner de un JCL: junta en una sola lista todo lo que depende del ambiente
 * y todavía no tiene regla, con valores sugeridos, para cargarlo de una vez.
 * No depende de VS Code; el panel solo dibuja este resultado.
 *
 * Usa el mismo recorrido que el motor (findDatasets), así que solo reporta
 * datasets que un cambio de ambiente de verdad tocaría.
 */

/** Líneas se informan desde 1, como las muestra el editor. */
export interface PrefixFinding {
    prefix: string;
    lines: number[];
    /** Valor por ambiente; el del ambiente actual es el propio prefijo. */
    values: Record<string, string>;
    basedOn?: string;
    /** Sin ninguna regla parecida, lo probable es que sea igual en todos. */
    suggestedAction: 'add' | 'ignore';
}

export interface EmbeddedDatasetFinding {
    dataset: string;
    lines: number[];
    /** Calificador que cambia de ambiente (DB2P). */
    token: string;
    /** Regla de donde sale ese valor (SYSTEM). */
    source: string;
    values: Record<string, string>;
}

export type ParameterStatus = 'configured' | 'unconfigured' | 'unknownValue';

export interface ParameterFinding {
    parameter: string;
    value: string;
    lines: number[];
    status: ParameterStatus;
}

/**
 * Un JOBLIB/STEPLIB sin plantilla. Se cambia como bloque entero (cada ambiente
 * puede tener otras librerías u otra cantidad), no dataset por dataset.
 */
export interface LibraryFinding {
    name: string;
    lines: number[];
    /** Las líneas tal como están en el JCL: son la plantilla del ambiente actual. */
    rawLines: string[];
    /** Datasets por ambiente; el del ambiente actual es lo que dice el JCL. */
    values: Record<string, string[]>;
}

export interface AnalysisResult {
    environment: string;
    environments: string[];
    libraries: LibraryFinding[];
    unknownPrefixes: PrefixFinding[];
    embeddedDatasets: EmbeddedDatasetFinding[];
    parameters: ParameterFinding[];
    configuredPrefixes: string[];
    /** Avisos para el panel (por ejemplo, un STEPLIB que no se puede ofrecer). */
    notes: string[];
}

export interface LibraryChoice {
    name: string;
    /** Ambiente del JCL analizado y sus líneas originales. */
    environment: string;
    rawLines: string[];
    values: Record<string, string[]>;
}

export interface AnalysisChoices {
    prefixes: { prefix: string; action: 'add' | 'ignore'; values: Record<string, string> }[];
    embeddedDatasets: { dataset: string; values: Record<string, string> }[];
    parameters: { parameter: string; values: Record<string, string> }[];
    libraries: LibraryChoice[];
}

/** Un bloque JOBLIB/STEPLIB tal como aparece en el JCL (líneas desde 0). */
export interface LibraryBlock {
    name: string;
    startLine: number;
    endLine: number;
    /** Columnas del nombre del DD en la primera línea, para subrayarlo. */
    nameStart: number;
    nameEnd: number;
    rawLines: string[];
    datasets: string[];
    /** false si alguna línea no trae un DSN= o sigue en la línea de abajo. */
    simple: boolean;
}

const LIBRARY_NAMES = ['JOBLIB', 'STEPLIB'];
const LIBRARY_START_REGEX = /^\/\/(JOBLIB|STEPLIB)\s+DD\b/i;
const ANONYMOUS_DD_REGEX = /^\/\/\s+DD\b/i;
const DSN_IN_LINE_REGEX = /(?<![A-Za-z0-9_&])DSN\s*=\s*([A-Za-z0-9@#$.\-]+)/i;

/**
 * Misma forma que buildLibraryLine() de media/configWebView.js, para que lo que
 * se guarda desde el escáner aparezca en la pestaña Librerías del panel.
 */
export function buildLibraryLine(name: string, dataset: string, isFirst: boolean): string {
    const label = isFirst ? name.toUpperCase().padEnd(8) : ' '.repeat(8);
    return `//${label} DD  DSN=${dataset},DISP=SHR`;
}

/**
 * Bloques JOBLIB/STEPLIB que todavía no tienen plantilla. Recorre igual que el
 * motor: la línea con el nombre y las continuaciones "//   DD" que siguen.
 */
export function findLibraryBlocks(config: JclEnvironmentsConfig, text: string): LibraryBlock[] {
    const configured = new Set(Object.keys(config.blockTemplates ?? {}).map(normalizePrefix));
    const parsed = new JclParser().parseText(text);
    const blocks: LibraryBlock[] = [];

    for (let i = 0; i < parsed.length; i++) {
        const line = parsed[i];
        const match = line.isMutable && line.type === JclLineType.DDStatement
            ? LIBRARY_START_REGEX.exec(line.rawText)
            : null;

        if (!match || configured.has(normalizePrefix(match[1]))) {
            continue;
        }

        let end = i;

        while (
            end + 1 < parsed.length &&
            parsed[end + 1].isMutable &&
            parsed[end + 1].type === JclLineType.DDStatement &&
            ANONYMOUS_DD_REGEX.test(parsed[end + 1].rawText)
        ) {
            end++;
        }

        const rawLines = parsed.slice(i, end + 1).map(candidate => candidate.rawText);
        const datasets = rawLines.map(raw => DSN_IN_LINE_REGEX.exec(raw)?.[1]);

        blocks.push({
            name: match[1].toUpperCase(),
            startLine: i,
            endLine: end,
            nameStart: 2,
            nameEnd: 2 + match[1].length,
            rawLines,
            datasets: datasets.filter((dataset): dataset is string => Boolean(dataset)),
            simple: datasets.every(Boolean) && rawLines.every(raw => !raw.trimEnd().endsWith(','))
        });

        i = end;
    }

    return blocks;
}

/** Bloques que el escáner ofrecería como librería (para subrayarlos en el editor). */
export function findOfferedLibraryBlocks(config: JclEnvironmentsConfig, text: string): LibraryBlock[] {
    return offerableLibraries(findLibraryBlocks(config, text), []).flat();
}

/**
 * Los bloques que el escáner ofrece como librería: simples y, si el nombre se
 * repite (un STEPLIB por paso), con el mismo contenido en todos. La plantilla
 * se aplica por nombre, así que un STEPLIB distinto en cada paso quedaría
 * pisado por uno solo.
 */
function offerableLibraries(blocks: LibraryBlock[], notes: string[]): LibraryBlock[][] {
    const groups = new Map<string, LibraryBlock[]>();

    for (const block of blocks) {
        groups.set(block.name, [...(groups.get(block.name) ?? []), block]);
    }

    const offered: LibraryBlock[][] = [];

    for (const [name, group] of groups) {
        const first = group[0].datasets.map(normalizePrefix).join('|');

        if (!group.every(block => block.simple)) {
            notes.push(`El ${name} tiene líneas que siguen en la línea de abajo o sin DSN=: configúralo a mano en la pestaña Bloques.`);
            continue;
        }

        if (!group.every(block => block.datasets.map(normalizePrefix).join('|') === first)) {
            notes.push(
                `El ${name} aparece en ${group.length} pasos con librerías distintas. Una plantilla se aplica a todos ` +
                'los que tienen ese nombre, así que no se ofrece como un solo bloque: sus datasets quedan como prefijos.'
            );
            continue;
        }

        offered.push(group);
    }

    return offered;
}

/**
 * Parámetros que suelen cambiar entre ambientes. Solo se proponen (sin marcar):
 * el escáner no puede saber si en tu instalación cambian o no.
 */
// MSGCLASS no va: es la clase de salida de los mensajes y no cambia de un
// ambiente a otro (lo confirmó el usuario).
const CANDIDATE_PARAMETERS = ['CLASS', 'SYSTEM', 'PLAN', 'QUALIFIER', 'OWNER', 'SYSAFF'];

/** Valores más cortos (A, D) aparecerían por casualidad como calificador. */
const MIN_EMBEDDED_TOKEN = 3;

const DEFAULT_ENVIRONMENTS = ['DESARROLLO', 'TEST', 'PRODUCCION'];

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function addLine(lines: number[], line: number): void {
    if (!lines.includes(line)) {
        lines.push(line);
    }
}

function valueForEnvironment(record: Record<string, string> | undefined, environment: string): string | undefined {
    const wanted = normalizePrefix(environment);

    for (const [key, value] of Object.entries(record ?? {})) {
        if (normalizePrefix(key) === wanted) {
            return value;
        }
    }

    return undefined;
}

/** Las mismas líneas donde el motor aplica parameterRules. */
function parameterLines(parsed: ParsedLine[]): ParsedLine[] {
    return parsed.filter(line =>
        (line.type === JclLineType.InlineData && line.inlineDataDd === 'SYSTSIN') ||
        (line.isMutable &&
            line.type !== JclLineType.Comment &&
            line.type !== JclLineType.Blank &&
            line.type !== JclLineType.InlineData &&
            line.type !== JclLineType.InlineDataEnd &&
            line.type !== JclLineType.InlineDataStart)
    );
}

export function analyzeJcl(config: JclEnvironmentsConfig, text: string, environment: string): AnalysisResult {
    const known = new EnvironmentDetector(config).getKnownEnvironments();
    const environments = known.length > 0 ? known : DEFAULT_ENVIRONMENTS;
    const others = environments.filter(candidate => normalizePrefix(candidate) !== normalizePrefix(environment));
    const engine = new ReplacementEngine(config);
    const notes: string[] = [];

    // ------------------------------------------------- librerías (JOBLIB/STEPLIB)
    // Van primero: sus datasets se cambian como bloque y no deben salir
    // también como prefijos o datasets sueltos.
    const libraryGroups = offerableLibraries(findLibraryBlocks(config, text), notes);
    const insideLibrary = new Set<number>();

    for (const group of libraryGroups) {
        for (const block of group) {
            for (let line = block.startLine; line <= block.endLine; line++) {
                insideLibrary.add(line);
            }
        }
    }

    const tokens = embeddedTokens(config, environment);

    const libraries: LibraryFinding[] = libraryGroups.map(group => {
        const block = group[0];
        const values: Record<string, string[]> = { [environment]: block.datasets };

        for (const other of others) {
            values[other] = block.datasets.map(dataset => suggestDataset(config, engine, tokens, dataset, environment, other));
        }

        const lines: number[] = [];
        group.forEach(each => {
            for (let line = each.startLine; line <= each.endLine; line++) {
                lines.push(line + 1);
            }
        });

        return { name: block.name, lines, rawLines: block.rawLines, values: orderByEnvironment(values, environments) };
    });

    const occurrences = engine.findDatasets(text).filter(occurrence => !insideLibrary.has(occurrence.line));

    // ------------------------------------------------------------ prefijos
    const prefixes = new Map<string, PrefixFinding>();
    const configuredPrefixes = new Set<string>();

    for (const occurrence of occurrences) {
        const prefix = normalizePrefix(occurrence.dataset.split('.')[0]);

        if (occurrence.kind === 'prefix') {
            configuredPrefixes.add(prefix);
            continue;
        }

        if (occurrence.kind !== 'unknown') {
            continue;
        }

        let finding = prefixes.get(prefix);

        if (!finding) {
            const values: Record<string, string> = { [environment]: prefix };
            let basedOn: string | undefined;

            for (const other of others) {
                const suggestion = suggestPrefix(config, prefix, environment, other);
                values[other] = suggestion.value;
                basedOn = basedOn ?? suggestion.basedOn;
            }

            finding = {
                prefix,
                lines: [],
                values: orderByEnvironment(values, environments),
                basedOn,
                suggestedAction: basedOn ? 'add' : 'ignore'
            };
            prefixes.set(prefix, finding);
        }

        addLine(finding.lines, occurrence.line + 1);
    }

    // ------------------------------------------- datasets que cambian por dentro
    const embedded = new Map<string, EmbeddedDatasetFinding>();

    for (const occurrence of occurrences) {
        if (occurrence.kind === 'complete' || occurrence.kind === 'other') {
            continue;
        }

        const qualifiers = occurrence.dataset.split('.');
        const index = qualifiers.findIndex((qualifier, position) => position > 0 && tokens.has(normalizePrefix(qualifier)));

        if (index === -1) {
            continue;
        }

        const key = normalizePrefix(occurrence.dataset);
        let finding = embedded.get(key);

        if (!finding) {
            const token = normalizePrefix(qualifiers[index]);
            const rule = tokens.get(token)!;
            const values: Record<string, string> = { [environment]: occurrence.dataset };

            for (const other of others) {
                const replacement = valueForEnvironment(rule.values, other);

                if (!replacement) {
                    continue;
                }

                const withPrefix = convertDataset(engine, occurrence.dataset, other).split('.');
                withPrefix[index] = replacement;
                values[other] = withPrefix.join('.');
            }

            finding = {
                dataset: occurrence.dataset,
                lines: [],
                token,
                source: rule.source,
                values: orderByEnvironment(values, environments)
            };
            embedded.set(key, finding);
        }

        addLine(finding.lines, occurrence.line + 1);
    }

    // ------------------------------------------------------------ parámetros
    const rules = new Map((config.parameterRules ?? [])
        .filter(rule => rule?.parameter)
        .map(rule => [normalizePrefix(rule.parameter), rule] as const));

    const names = new Set([...rules.keys(), ...CANDIDATE_PARAMETERS]);
    names.delete('DSN');

    const parameters = new Map<string, ParameterFinding>();
    const lines = parameterLines(new JclParser().parseText(text));

    for (const name of names) {
        const regex = new RegExp(`(?<![A-Za-z0-9_&])${escapeRegExp(name)}\\s*(?:=|\\()\\s*([^,\\s)]+)`, 'gi');
        const rule = rules.get(name);

        for (const line of lines) {
            for (const match of line.rawText.matchAll(regex)) {
                const value = match[1];
                const status: ParameterStatus = !rule
                    ? 'unconfigured'
                    : Object.values(rule.values ?? {}).some(known => normalizePrefix(known) === normalizePrefix(value))
                        ? 'configured'
                        : 'unknownValue';

                const key = `${name}=${normalizePrefix(value)}`;
                let finding = parameters.get(key);

                if (!finding) {
                    finding = { parameter: rule?.parameter ?? name, value, lines: [], status };
                    parameters.set(key, finding);
                }

                addLine(finding.lines, line.lineNumber + 1);
            }
        }
    }

    return {
        environment,
        environments,
        libraries,
        notes,
        unknownPrefixes: [...prefixes.values()].sort((a, b) => a.prefix.localeCompare(b.prefix)),
        embeddedDatasets: [...embedded.values()].sort((a, b) => a.dataset.localeCompare(b.dataset)),
        parameters: [...parameters.values()].sort((a, b) =>
            a.parameter.localeCompare(b.parameter) || a.value.localeCompare(b.value)
        ),
        configuredPrefixes: [...configuredPrefixes].sort()
    };
}

export type EmbeddedTokens = Map<string, { source: string; values: Record<string, string> }>;

/**
 * Valores de parameterRules del ambiente actual que pueden aparecer como
 * calificador de un dataset (DB2P en DB2.DB2P.RUNLIB.LOAD).
 */
export function embeddedTokens(config: JclEnvironmentsConfig, environment: string): EmbeddedTokens {
    const tokens: EmbeddedTokens = new Map();

    for (const rule of config.parameterRules ?? []) {
        const current = normalizePrefix(valueForEnvironment(rule?.values, environment));

        if (current.length >= MIN_EMBEDDED_TOKEN && !tokens.has(current)) {
            tokens.set(current, { source: rule.parameter, values: rule.values });
        }
    }

    return tokens;
}

/**
 * Cómo se llamaría un dataset en otro ambiente, para sugerirlo: el prefijo
 * según las reglas (o según el patrón, si el prefijo todavía no tiene regla) y
 * los calificadores que son valores de ambiente (DB2P → DB2D).
 */
export function suggestDataset(
    config: JclEnvironmentsConfig,
    engine: ReplacementEngine,
    tokens: EmbeddedTokens,
    dataset: string,
    fromEnvironment: string,
    toEnvironment: string
): string {
    let converted = convertDataset(engine, dataset, toEnvironment);

    if (converted === dataset) {
        const prefix = dataset.split('.')[0];
        const suggestion = suggestPrefix(config, prefix, fromEnvironment, toEnvironment);

        if (suggestion.basedOn) {
            converted = suggestion.value + dataset.slice(prefix.length);
        }
    }

    return converted
        .split('.')
        .map((qualifier, position) => {
            const token = position > 0 ? tokens.get(normalizePrefix(qualifier)) : undefined;
            return token ? valueForEnvironment(token.values, toEnvironment) ?? qualifier : qualifier;
        })
        .join('.');
}

/** Dataset con el prefijo ya convertido por las reglas actuales. */
function convertDataset(engine: ReplacementEngine, dataset: string, environment: string): string {
    const result = engine.applyEnvironmentToText(`//X DD DSN=${dataset}`, environment);
    return result.text.slice('//X DD DSN='.length);
}

function orderByEnvironment<T>(values: Record<string, T>, environments: string[]): Record<string, T> {
    const ordered: Record<string, T> = {};

    for (const environment of environments) {
        if (values[environment] !== undefined) {
            ordered[environment] = values[environment];
        }
    }

    return ordered;
}

function cleanValues(values: Record<string, string>, transform: (value: string) => string | undefined): Record<string, string> {
    const cleaned: Record<string, string> = {};

    for (const [environment, value] of Object.entries(values ?? {})) {
        const result = transform(String(value ?? '').trim());

        if (result) {
            cleaned[environment] = result;
        }
    }

    return cleaned;
}

/**
 * Guarda de una vez lo elegido en el panel. Por cada prefijo nuevo que repite
 * un valor de otra tarjeta llama a `decide`: true sobrescribe, false deja la
 * anterior y undefined cancela todo (devuelve undefined y no cambia nada).
 */
export async function applyAnalysisChoices(
    config: JclEnvironmentsConfig,
    choices: AnalysisChoices,
    decide: (conflict: PrefixConflict, mapping: PrefixMapping) => Promise<boolean | undefined>
): Promise<JclEnvironmentsConfig | undefined> {
    let result: JclEnvironmentsConfig = { ...config };

    for (const choice of choices.prefixes ?? []) {
        const prefix = extractPrefix(choice.prefix);

        if (!prefix) {
            continue;
        }

        if (choice.action === 'ignore') {
            result = addIgnoredPrefix(result, prefix);
            continue;
        }

        const environmentTargets = cleanValues(choice.values, value => (value.includes('.') ? undefined : extractPrefix(value)));

        if (Object.keys(environmentTargets).length === 0) {
            continue;
        }

        const mapping: PrefixMapping = { sourcePrefix: prefix, environmentTargets };
        const overwrite = new Set<string>();

        for (const conflict of findPrefixConflicts(result, mapping)) {
            const answer = await decide(conflict, mapping);

            if (answer === undefined) {
                return undefined;
            }

            if (answer) {
                overwrite.add(conflict.value);
            }
        }

        result = applyPrefixMapping(result, mapping, overwrite);
    }

    for (const choice of choices.embeddedDatasets ?? []) {
        const environments = cleanValues(choice.values, value => value.toUpperCase() || undefined);

        if (Object.keys(environments).length > 1) {
            result = {
                ...result,
                completeDatasetRules: [...(result.completeDatasetRules ?? []), { name: choice.dataset, environments }]
            };
        }
    }

    for (const choice of choices.libraries ?? []) {
        const name = normalizePrefix(choice.name);

        if (!LIBRARY_NAMES.includes(name)) {
            continue;
        }

        const original = choice.rawLines
            .map(raw => DSN_IN_LINE_REGEX.exec(raw)?.[1] ?? '')
            .map(normalizePrefix);

        const templates: Record<string, string[]> = {};

        for (const [environment, list] of Object.entries(choice.values ?? {})) {
            const datasets = (list ?? []).map(dataset => String(dataset).trim().toUpperCase()).filter(Boolean);

            if (datasets.length === 0) {
                continue;
            }

            // El ambiente del JCL, sin cambios, se guarda con sus líneas tal
            // cual: así la detección lo reconoce y volver a él no reformatea nada.
            const unchanged =
                normalizePrefix(environment) === normalizePrefix(choice.environment) &&
                datasets.join('|') === original.join('|');

            templates[environment] = unchanged
                ? [...choice.rawLines]
                : datasets.map((dataset, index) => buildLibraryLine(name, dataset, index === 0));
        }

        if (Object.keys(templates).length > 0) {
            result = { ...result, blockTemplates: { ...(result.blockTemplates ?? {}), [name]: templates } };
        }
    }

    for (const choice of choices.parameters ?? []) {
        const name = normalizePrefix(choice.parameter);
        const exists = (result.parameterRules ?? []).some(rule => normalizePrefix(rule.parameter) === name);
        const values = cleanValues(choice.values, value => value || undefined);

        if (!exists && name && Object.keys(values).length > 0) {
            result = {
                ...result,
                parameterRules: [...(result.parameterRules ?? []), { parameter: choice.parameter, values }]
            };
        }
    }

    return result;
}
