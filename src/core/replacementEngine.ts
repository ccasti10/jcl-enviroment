import { JclLineType, ParsedLine } from './types';
import { JclParser } from './jclParser';
import { ControlStatementScanner, DatasetSpan, CONTROL_VERBS, FTP_VERBS, looksLikeIdcams } from './controlStatementScanner';
import {
    CompleteDatasetRule,
    JclEnvironmentsConfig,
    PrefixMapping
} from './config.types';

export interface ReplacementResult {
    text: string;
    replacements: number;
    unknownPrefixes: string[];
    warnings: string[];
    /** Reglas configuradas que no calzaron con nada en este JCL. */
    unusedRules: string[];
    /** Reglas que sí calzaron, en el orden en que se aplicaron (para el probador). */
    usedRules: string[];
}

/** Dónde aparece un prefijo sin configurar, en columnas de la línea original. */
export interface UnknownPrefixOccurrence {
    prefix: string;
    /** Línea (0 = primera) del texto original. */
    line: number;
    start: number;
    end: number;
}

/**
 * Cómo trata el motor un dataset: con regla de dataset completo, con regla de
 * prefijo, con prefijo sin configurar, con prefijo ignorado, u otro (sin punto
 * o con caracteres que no forman un prefijo).
 */
export type DatasetKind = 'complete' | 'prefix' | 'unknown' | 'ignored' | 'other';

/** Un dataset tal como el motor lo recorre, en columnas de la línea original. */
export interface DatasetOccurrence {
    dataset: string;
    kind: DatasetKind;
    line: number;
    start: number;
    end: number;
}

/**
 * Ambiente que no existe en ninguna regla: recorrer el JCL "hacia" él no
 * reemplaza nada, así que las columnas que se registran son las originales.
 */
const SCAN_ONLY_ENVIRONMENT = '\u0000SOLO-UBICAR';

interface EngineLine extends ParsedLine {
    fromTemplate?: boolean;
}

interface CompleteDatasetMatch {
    rule: CompleteDatasetRule;
    environmentKey: string;
    dataset: string;
}

/** Data en línea que son comandos de control, según el programa del paso. */
type ControlData = 'idcams' | 'ftp';

interface ReplacementContext {
    targetEnvironment: string;
    replacements: number;
    unknownPrefixes: Set<string>;
    warnings: Set<string>;
    /** Etiquetas de las reglas que sí calzaron, para detectar las que no. */
    usedRules: Set<string>;
    /** Bloques de data en línea que son comandos de control, y de cuál. */
    controlData: Map<ParsedLine, ControlData>;
    /** Sigue los DELETE/ALTER del bloque de data en línea vigente. */
    scanner: ControlStatementScanner;
    /** Prefijos que nunca se avisan como desconocidos. */
    ignoredPrefixes: Set<string>;
    /** Línea original que se está procesando (-1 para líneas de plantilla). */
    currentLine: number;
    /** Si está, se registra aquí cada dataset recorrido, con su ubicación. */
    datasetOccurrences?: DatasetOccurrence[];
}

const DSN_REGEX = /(?<![A-Za-z0-9_&])(DSN\s*=\s*)([A-Za-z0-9@#$\.\-]+)/gi;
const ANONYMOUS_DD_REGEX = /^\/\/\s+DD\b/i;
const IDCAMS_NAME_REGEX = /\b(NAME|RELATE|PATHENTRY|NEWNAME)(\s*\(\s*'?)([A-Za-z0-9@#$][A-Za-z0-9@#$.\-]*)/gi;

// El procesador de comandos DSN (`RUN PROGRAM(...) PLAN(...) LIB('dataset')`)
// siempre lee de SYSTSIN, corra bajo IKJEFT01 o bajo un PROC que lo invoque.
// Por eso la marca es el nombre del DD y no el PGM= del step.
const DSN_LIB_REGEX = /\b(LIB\s*\(\s*)(')?([A-Za-z0-9@#$][A-Za-z0-9@#$.\-]*)(')?(\s*\))/gi;

export class ReplacementEngine {
    private readonly parser = new JclParser();

    constructor(private readonly config: JclEnvironmentsConfig) {}

    /**
     * Aplica el ambiente destino al texto JCL completo.
     */
    public applyEnvironmentToText(
        text: string,
        targetEnvironment: string
    ): ReplacementResult {
        const eol = text.includes('\r\n') ? '\r\n' : '\n';

        if (!targetEnvironment || targetEnvironment.trim().length === 0) {
            return {
                text,
                replacements: 0,
                unknownPrefixes: [],
                warnings: ['No se indicó un ambiente destino válido.'],
                unusedRules: [],
                usedRules: []
            };
        }

        const { lines: finalLines, ctx } = this.run(text, targetEnvironment);

        return {
            text: finalLines.join(eol),
            replacements: ctx.replacements,
            unknownPrefixes: Array.from(ctx.unknownPrefixes).sort(),
            warnings: Array.from(ctx.warnings).sort(),
            unusedRules: this.collectRuleLabels().filter(label => !ctx.usedRules.has(label)),
            usedRules: Array.from(ctx.usedRules)
        };
    }

    /**
     * Dónde aparece cada prefijo sin configurar (para subrayarlo en el editor).
     * Hace el mismo recorrido que un cambio de ambiente, así que marca justo
     * los datasets que ese cambio dejaría sin tocar.
     */
    public findUnknownPrefixes(text: string): UnknownPrefixOccurrence[] {
        return this.findDatasets(text)
            .filter(occurrence => occurrence.kind === 'unknown')
            .map(occurrence => {
                const prefix = occurrence.dataset.split('.')[0];

                return {
                    prefix: this.normalize(prefix),
                    line: occurrence.line,
                    start: occurrence.start,
                    end: occurrence.start + prefix.length
                };
            });
    }

    /** Todos los datasets que un cambio de ambiente recorrería, con su tipo. */
    public findDatasets(text: string): DatasetOccurrence[] {
        const occurrences: DatasetOccurrence[] = [];
        this.run(text, SCAN_ONLY_ENVIRONMENT, occurrences);
        return occurrences;
    }

    private run(
        text: string,
        targetEnvironment: string,
        datasetOccurrences?: DatasetOccurrence[]
    ): { lines: string[]; ctx: ReplacementContext } {
        const parsed = this.parser.parseText(text);

        const ctx: ReplacementContext = {
            targetEnvironment,
            replacements: 0,
            unknownPrefixes: new Set<string>(),
            warnings: new Set<string>(),
            usedRules: new Set<string>(),
            controlData: this.findControlData(parsed),
            scanner: new ControlStatementScanner(),
            ignoredPrefixes: new Set(
                (Array.isArray(this.config.ignoredPrefixes) ? this.config.ignoredPrefixes : [])
                    .map(prefix => this.normalize(prefix))
                    .filter(prefix => prefix.length > 0)
            ),
            currentLine: -1,
            datasetOccurrences
        };

        const completeDatasetIndex = this.buildCompleteDatasetIndex();

        // 1. Bloques completos.
        const blockProcessed = this.applyBlockTemplates(parsed, targetEnvironment, ctx);

        // 2/3/4. Datasets completos, prefijos y parámetros.
        const lines = blockProcessed.map(line => {
            ctx.currentLine = line.fromTemplate ? -1 : line.lineNumber;
            return this.applyLineLevelReplacements(line, targetEnvironment, completeDatasetIndex, ctx);
        });

        return { lines, ctx };
    }

    // =====================================================================
    // BLOCK TEMPLATES
    // =====================================================================

    private applyBlockTemplates(
        parsed: ParsedLine[],
        targetEnvironment: string,
        ctx: ReplacementContext
    ): EngineLine[] {
        const blockTemplates = this.config.blockTemplates ?? {};
        const blockNames = Object.keys(blockTemplates);
        const output: EngineLine[] = [];

        let i = 0;

        while (i < parsed.length) {
            const line = parsed[i];

            if (!line.isMutable || line.type !== JclLineType.DDStatement) {
                output.push(line);
                i++;
                continue;
            }

            const blockName = this.findBlockName(line.rawText, blockNames);

            if (!blockName) {
                output.push(line);
                i++;
                continue;
            }

            ctx.usedRules.add(this.blockLabel(blockName));

            const blockEnd = this.findBlockEnd(parsed, i);
            const templateByEnvironment = blockTemplates[blockName];
            const targetTemplate = this.getRecordValueByEnv<string[]>(
                templateByEnvironment,
                targetEnvironment
            );

            if (!Array.isArray(targetTemplate)) {
                ctx.warnings.add(
                    `El bloque "${blockName}" no tiene plantilla para el ambiente "${targetEnvironment}".`
                );

                // Si falta plantilla, protegemos el bloque actual para no modificarlo parcialmente.
                for (let j = i; j <= blockEnd; j++) {
                    output.push({
                        ...parsed[j],
                        isMutable: false
                    });
                }

                i = blockEnd + 1;
                continue;
            }

            const existingLines = parsed.slice(i, blockEnd + 1).map(l => l.rawText);
            const templateLines = targetTemplate.map(templateLine => String(templateLine));

            const changed = !this.areArraysEqual(existingLines, templateLines);

            if (changed) {
                ctx.replacements += 1;
            }

            for (const templateLine of templateLines) {
                output.push({
                    lineNumber: -1,
                    rawText: templateLine,
                    type: JclLineType.JclStatement,
                    isMutable: false,
                    fromTemplate: true
                });
            }

            i = blockEnd + 1;
        }

        return output;
    }

    private findBlockName(rawText: string, blockNames: string[]): string | undefined {
        for (const blockName of blockNames) {
            const regex = new RegExp(
                `^\\/\\/${this.escapeRegExp(blockName)}\\s+DD\\b`,
                'i'
            );

            if (regex.test(rawText)) {
                return blockName;
            }
        }

        return undefined;
    }

    private findBlockEnd(parsed: ParsedLine[], startIndex: number): number {
        let end = startIndex;

        for (let i = startIndex + 1; i < parsed.length; i++) {
            const line = parsed[i];

            if (!line.isMutable || line.type !== JclLineType.DDStatement) {
                break;
            }

            if (!ANONYMOUS_DD_REGEX.test(line.rawText)) {
                break;
            }

            end = i;
        }

        return end;
    }

    // =====================================================================
    // LINE LEVEL REPLACEMENTS
    // =====================================================================

    private applyLineLevelReplacements(
        line: EngineLine,
        targetEnvironment: string,
        completeDatasetIndex: Map<string, CompleteDatasetMatch>,
        ctx: ReplacementContext
    ): string {
        if (line.fromTemplate) {
            return line.rawText;
        }

        // Cada bloque de data en línea arranca sin comandos pendientes, y con
        // los verbos que nombran datasets del programa del paso.
        if (line.type === JclLineType.InlineDataStart) {
            ctx.scanner = new ControlStatementScanner(line.execProgram === 'FTP' ? FTP_VERBS : CONTROL_VERBS);
        }

        // Excepción acotada a la Regla 2: los datasets que nombran los comandos
        // de control de IDCAMS (DELETE, ALTER, DEFINE ... NAME(...)) y los de
        // FTP (PUT, GET) también deben migrar de ambiente, aunque vivan dentro
        // de un SYSIN DD * o un INPUT DD *. El resto de la data en línea sigue
        // intocable.
        if (line.type === JclLineType.InlineData && ctx.controlData.has(line)) {
            return this.replaceControlDatasets(
                line.rawText,
                targetEnvironment,
                completeDatasetIndex,
                ctx,
                ctx.controlData.get(line) as ControlData
            );
        }

        // Misma excepción para el LIB('dataset') del procesador de comandos DSN,
        // que siempre llega por SYSTSIN.
        if (line.type === JclLineType.InlineData && line.inlineDataDd === 'SYSTSIN') {
            return this.replaceDsnCommandDatasets(line.rawText, targetEnvironment, completeDatasetIndex, ctx);
        }

        if (!line.isMutable) {
            return line.rawText;
        }

        // Comentarios, blancos y data en línea no se tocan.
        if (
            line.type === JclLineType.Comment ||
            line.type === JclLineType.Blank ||
            line.type === JclLineType.InlineData ||
            line.type === JclLineType.InlineDataEnd ||
            line.type === JclLineType.InlineDataStart
        ) {
            return line.rawText;
        }

        let text = line.rawText;

        // Complete dataset rules + prefix mappings.
        text = this.replaceDatasets(text, targetEnvironment, completeDatasetIndex, ctx);

        // Parameter rules.
        text = this.replaceParameters(text, targetEnvironment, ctx);

        return text;
    }

    // =====================================================================
    // DSN REPLACEMENTS
    // =====================================================================

    private replaceDatasets(
        line: string,
        targetEnvironment: string,
        completeDatasetIndex: Map<string, CompleteDatasetMatch>,
        ctx: ReplacementContext
    ): string {
        return line.replace(
            DSN_REGEX,
            (match: string, dsnKeyword: string, dataset: string, offset: number) => {
                const newDataset = this.resolveDataset(
                    dataset, targetEnvironment, completeDatasetIndex, ctx, offset + dsnKeyword.length
                );

                if (newDataset === undefined) {
                    return match;
                }

                ctx.replacements += 1;
                return dsnKeyword + newDataset;
            }
        );
    }

    /**
     * Marca la data en línea que son comandos de control. IDCAMS: la de un step
     * PGM=IDCAMS, o el SYSIN de un step que llama a un PROC cuando todos sus
     * comandos son de IDCAMS (el PGM= queda dentro del PROC y no se ve desde el
     * JCL). FTP: la de un step PGM=FTP.
     */
    private findControlData(parsed: ParsedLine[]): Map<ParsedLine, ControlData> {
        const controlData = new Map<ParsedLine, ControlData>();

        for (let i = 0; i < parsed.length; i++) {
            const start = parsed[i];

            if (start.type !== JclLineType.InlineDataStart) {
                continue;
            }

            const block: ParsedLine[] = [];

            for (let j = i + 1; j < parsed.length && parsed[j].type === JclLineType.InlineData; j++) {
                block.push(parsed[j]);
            }

            const isIdcams =
                start.execProgram === 'IDCAMS' ||
                (start.execProgram === undefined &&
                    start.execProcedure !== undefined &&
                    start.inlineDataDd === 'SYSIN' &&
                    looksLikeIdcams(block.map(line => line.rawText)));

            const kind: ControlData | undefined = isIdcams
                ? 'idcams'
                : start.execProgram === 'FTP'
                    ? 'ftp'
                    : undefined;

            if (kind !== undefined) {
                block.forEach(line => controlData.set(line, kind));
            }
        }

        return controlData;
    }

    /**
     * Sustituye los datasets que nombran DELETE y ALTER (los ubica el scanner,
     * que entiende comillas, listas y continuaciones con '-').
     */
    private replaceSpans(
        line: string,
        spans: DatasetSpan[],
        targetEnvironment: string,
        completeDatasetIndex: Map<string, CompleteDatasetMatch>,
        ctx: ReplacementContext
    ): string {
        let text = line;

        // De derecha a izquierda, para que un reemplazo más largo no corra
        // las posiciones de los que faltan.
        for (const span of [...spans].sort((a, b) => b.start - a.start)) {
            const dataset = text.slice(span.start, span.end);
            const newDataset = this.resolveDataset(
                dataset, targetEnvironment, completeDatasetIndex, ctx, span.start
            );

            if (newDataset === undefined) {
                continue;
            }

            ctx.replacements += 1;
            text = text.slice(0, span.start) + newDataset + text.slice(span.end);
        }

        return text;
    }

    /**
     * Sustituye los datasets que nombran los comandos de control de un bloque de
     * data en línea: DELETE/ALTER en IDCAMS, PUT/GET en FTP. En IDCAMS además
     * entran los NAME(...)/RELATE(...)/PATHENTRY(...)/NEWNAME(...).
     */
    private replaceControlDatasets(
        line: string,
        targetEnvironment: string,
        completeDatasetIndex: Map<string, CompleteDatasetMatch>,
        ctx: ReplacementContext,
        kind: ControlData
    ): string {
        let text = this.replaceSpans(
            line,
            ctx.scanner.scanLine(line),
            targetEnvironment,
            completeDatasetIndex,
            ctx
        );

        if (kind !== 'idcams') {
            return text;
        }

        text = text.replace(
            IDCAMS_NAME_REGEX,
            (match: string, keyword: string, opening: string, dataset: string, offset: number) => {
                const newDataset = this.resolveDataset(
                    dataset, targetEnvironment, completeDatasetIndex, ctx,
                    offset + keyword.length + opening.length
                );

                if (newDataset === undefined) {
                    return match;
                }

                ctx.replacements += 1;
                return keyword + opening + newDataset;
            }
        );

        return text;
    }

    /**
     * Sustituye el dataset de LIB('dataset') dentro de un bloque SYSTSIN DD *.
     * El dataset va entre comillas simples opcionales, que se preservan.
     */
    private replaceDsnCommandDatasets(
        line: string,
        targetEnvironment: string,
        completeDatasetIndex: Map<string, CompleteDatasetMatch>,
        ctx: ReplacementContext
    ): string {
        // El DELETE de TSO tiene la misma sintaxis que el de IDCAMS.
        const withDeletes = this.replaceSpans(
            line,
            ctx.scanner.scanLine(line),
            targetEnvironment,
            completeDatasetIndex,
            ctx
        );

        const text = withDeletes.replace(
            DSN_LIB_REGEX,
            (match: string, opening: string, openQuote: string | undefined, dataset: string, closeQuote: string | undefined, closing: string, offset: number) => {
                const newDataset = this.resolveDataset(
                    dataset, targetEnvironment, completeDatasetIndex, ctx,
                    offset + opening.length + (openQuote ?? '').length
                );

                if (newDataset === undefined) {
                    return match;
                }

                ctx.replacements += 1;
                return opening + (openQuote ?? '') + newDataset + (closeQuote ?? '') + closing;
            }
        );

        // SYSTEM(DB2P), PLAN(PPISI) y demás no son datasets: salen de parameterRules.
        return this.replaceParameters(text, targetEnvironment, ctx);
    }

    /**
     * Resuelve el valor destino de un dataset: Complete Dataset Rules (prioridad 1),
     * luego Prefix Mappings (prioridad 2). undefined = sin cambio.
     */
    private resolveDataset(
        dataset: string,
        targetEnvironment: string,
        completeDatasetIndex: Map<string, CompleteDatasetMatch>,
        ctx: ReplacementContext,
        /** Columna del dataset en la línea, para ubicar prefijos desconocidos. */
        start?: number
    ): string | undefined {
        if (!dataset || dataset.startsWith('&')) {
            return undefined;
        }

        const record = (kind: DatasetKind): void => {
            if (ctx.datasetOccurrences && start !== undefined && ctx.currentLine >= 0) {
                ctx.datasetOccurrences.push({ dataset, kind, line: ctx.currentLine, start, end: start + dataset.length });
            }
        };

        const normalizedDataset = this.normalize(dataset);

        // ------------------------------------------------------------
        // Prioridad 1: Complete Dataset Rules
        // ------------------------------------------------------------
        const completeMatch = completeDatasetIndex.get(normalizedDataset);

        if (completeMatch) {
            record('complete');

            // La regla calzó aunque el valor destino sea igual al actual.
            ctx.usedRules.add(this.completeDatasetLabel(completeMatch.rule));

            const targetValue = this.getRecordValueByEnv<string>(
                completeMatch.rule.environments,
                targetEnvironment
            );

            if (targetValue === undefined) {
                const ruleName = completeMatch.rule.name ?? normalizedDataset;
                ctx.warnings.add(
                    `La regla de dataset completo "${ruleName}" no define valor para el ambiente "${targetEnvironment}".`
                );
                return undefined;
            }

            return targetValue === dataset ? undefined : targetValue;
        }

        // ------------------------------------------------------------
        // Prioridad 2: Prefix Mappings
        // ------------------------------------------------------------
        const segments = dataset.split('.');
        const prefix = segments[0];
        const prefixGroup = this.findPrefixGroup(prefix);

        if (!prefixGroup) {
            // Prefijo desconocido, salvo que el usuario haya pedido ignorarlo.
            const normalizedPrefix = this.normalize(prefix);

            const looksLikePrefix = dataset.includes('.') && /^[A-Za-z0-9@#$\-]+$/.test(prefix);

            if (looksLikePrefix && ctx.ignoredPrefixes.has(normalizedPrefix)) {
                record('ignored');
            } else if (looksLikePrefix) {
                ctx.unknownPrefixes.add(normalizedPrefix);
                record('unknown');
            } else {
                record('other');
            }

            return undefined;
        }

        record('prefix');
        ctx.usedRules.add(this.prefixLabel(prefixGroup));

        const targetPrefix = this.getRecordValueByEnv<string>(
            prefixGroup.environmentTargets,
            targetEnvironment
        );

        if (targetPrefix === undefined) {
            ctx.warnings.add(
                `El prefijo "${prefix}" no define valor para el ambiente "${targetEnvironment}".`
            );
            return undefined;
        }

        let newDataset: string;

        if (dataset.includes('.')) {
            const prefixRegex = new RegExp(
                `^${this.escapeRegExp(prefix)}(?=\\.)`,
                'i'
            );

            newDataset = dataset.replace(prefixRegex, targetPrefix);
        } else {
            newDataset = targetPrefix;
        }

        return newDataset === dataset ? undefined : newDataset;
    }

    private findPrefixGroup(prefix: string): PrefixMapping | undefined {
        const normalizedPrefix = this.normalize(prefix);
        const mappings = this.config.prefixMappings ?? [];

        for (const mapping of mappings) {
            if (!mapping || !mapping.environmentTargets) {
                continue;
            }

            if (this.normalize(mapping.sourcePrefix) === normalizedPrefix) {
                return mapping;
            }

            const targetValues = Object.values(mapping.environmentTargets);

            if (targetValues.some(value => this.normalize(value) === normalizedPrefix)) {
                return mapping;
            }
        }

        return undefined;
    }

    private buildCompleteDatasetIndex(): Map<string, CompleteDatasetMatch> {
        const index = new Map<string, CompleteDatasetMatch>();
        const rules = this.config.completeDatasetRules ?? [];

        for (const rule of rules) {
            if (!rule || !rule.environments) {
                continue;
            }

            for (const [environmentKey, dataset] of Object.entries(rule.environments)) {
                if (typeof dataset !== 'string' || dataset.trim().length === 0) {
                    continue;
                }

                const normalizedDataset = this.normalize(dataset);

                if (!index.has(normalizedDataset)) {
                    index.set(normalizedDataset, {
                        rule,
                        environmentKey,
                        dataset
                    });
                }
            }
        }

        return index;
    }

    // =====================================================================
    // PARAMETER REPLACEMENTS
    // =====================================================================

    private replaceParameters(
        line: string,
        targetEnvironment: string,
        ctx: ReplacementContext
    ): string {
        let result = line;
        const rules = this.config.parameterRules ?? [];

        for (const rule of rules) {
            if (!rule || !rule.parameter || !rule.values) {
                continue;
            }

            // DSN se procesa en el motor de datasets, no como parámetro simple.
            if (this.normalize(rule.parameter) === 'DSN') {
                continue;
            }

            // Acepta PARAM=valor y PARAM(valor): el procesador de comandos DSN
            // usa la forma con paréntesis (SYSTEM(DB2P), PLAN(PPISI)).
            const paramRegex = new RegExp(
                `(?<![A-Za-z0-9_&])(${this.escapeRegExp(rule.parameter)}\\s*(?:=|\\()\\s*)([^,\\s)]+)`,
                'gi'
            );

            result = result.replace(
                paramRegex,
                (match: string, paramKeyword: string, currentValue: string) => {
                    const knownValues = Object.values(rule.values);
                    const normalizedCurrentValue = this.normalize(currentValue);

                    const currentIsKnown = knownValues.some(
                        value => this.normalize(value) === normalizedCurrentValue
                    );

                    if (!currentIsKnown) {
                        // La palabra clave está en el JCL pero su valor no figura
                        // en la regla: casi siempre es la regla la que está mal.
                        ctx.warnings.add(
                            `El parámetro "${rule.parameter}" aparece con el valor "${currentValue}", que no está entre los valores de la regla.`
                        );
                        return match;
                    }

                    // La regla reconoció el valor, aunque el destino sea el mismo.
                    ctx.usedRules.add(this.parameterLabel(rule));

                    const targetValue = this.getRecordValueByEnv<string>(
                        rule.values,
                        targetEnvironment
                    );

                    if (targetValue === undefined) {
                        ctx.warnings.add(
                            `El parámetro "${rule.parameter}" no define valor para el ambiente "${targetEnvironment}".`
                        );
                        return match;
                    }

                    if (targetValue === currentValue) {
                        return match;
                    }

                    ctx.replacements += 1;
                    return paramKeyword + targetValue;
                }
            );
        }

        return result;
    }

    // =====================================================================
    // HELPERS
    // =====================================================================

    // ---------------------------------------------------------------------
    // Etiquetas de reglas (para reportar las que no calzaron con nada)
    // ---------------------------------------------------------------------

    private prefixLabel(mapping: PrefixMapping): string {
        return `prefijo "${mapping.sourcePrefix}"`;
    }

    private completeDatasetLabel(rule: CompleteDatasetRule): string {
        return `dataset completo "${rule.name ?? Object.values(rule.environments ?? {})[0] ?? '?'}"`;
    }

    private parameterLabel(rule: { parameter: string }): string {
        return `parámetro "${rule.parameter}"`;
    }

    private blockLabel(blockName: string): string {
        return `bloque "${blockName}"`;
    }

    /** Todas las reglas configuradas, en el mismo formato que usedRules. */
    private collectRuleLabels(): string[] {
        const labels: string[] = [];

        for (const mapping of this.config.prefixMappings ?? []) {
            if (mapping?.sourcePrefix) {
                labels.push(this.prefixLabel(mapping));
            }
        }

        for (const rule of this.config.completeDatasetRules ?? []) {
            if (rule?.environments) {
                labels.push(this.completeDatasetLabel(rule));
            }
        }

        for (const rule of this.config.parameterRules ?? []) {
            if (rule?.parameter && this.normalize(rule.parameter) !== 'DSN') {
                labels.push(this.parameterLabel(rule));
            }
        }

        for (const blockName of Object.keys(this.config.blockTemplates ?? {})) {
            labels.push(this.blockLabel(blockName));
        }

        return labels;
    }

    private getRecordValueByEnv<T>(
        record: Record<string, T> | undefined,
        targetEnvironment: string
    ): T | undefined {
        if (!record) {
            return undefined;
        }

        const normalizedTarget = this.normalize(targetEnvironment);

        for (const [environmentKey, value] of Object.entries(record)) {
            if (this.normalize(environmentKey) === normalizedTarget) {
                return value;
            }
        }

        return undefined;
    }

    private normalize(value: string | undefined | null): string {
        if (value === undefined || value === null) {
            return '';
        }

        return String(value)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim()
            .toUpperCase();
    }

    private escapeRegExp(value: string): string {
        return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    private areArraysEqual(a: string[], b: string[]): boolean {
        if (a.length !== b.length) {
            return false;
        }

        return a.every((value, index) => value === b[index]);
    }
}