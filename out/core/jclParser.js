"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.JclParser = void 0;
const types_1 = require("./types");
// El nombre del DD puede venir calificado con el paso del PROC que se
// reemplaza (//PASO1.SYSIN DD *) y llevar caracteres nacionales (@ # $).
// El grupo 1 es siempre el DDNAME, sin el paso.
const DD_NAME = '(?:[A-Z0-9@#$]{1,8}\\.)?([A-Z0-9@#$]{1,8})';
const INLINE_DATA_START_REGEX = new RegExp(`^\\/\\/(?:${DD_NAME})?\\s+DD\\s+(\\*|DATA\\b)`, 'i');
const INLINE_DATA_END_PREFIX = '/*';
const COMMENT_PREFIX = '//*';
const DD_STANDARD_REGEX = new RegExp(`^\\/\\/(?:${DD_NAME})?\\s+DD\\s+`, 'i');
const EXEC_REGEX = /^\/\/\S*\s+EXEC\s+(.*)$/i;
const EXEC_PGM_REGEX = /^PGM\s*=\s*([A-Za-z0-9@#$]+)/i;
const EXEC_PROC_REGEX = /^(?:PROC\s*=\s*)?([A-Za-z0-9@#$]+)/i;
class JclParser {
    /**
     * Parsea texto JCL completo.
     * Útil para motor de reemplazo y tests unitarios.
     */
    parseText(text) {
        const lines = text.split(/\r?\n/);
        return this.parseLines(lines);
    }
    /**
     * Parsea línea por línea aplicando Regla 1 y Regla 2.
     */
    parseLines(lines) {
        const parsedLines = [];
        let isInInlineData = false;
        let currentProgram;
        let currentProcedure;
        let currentInlineDd;
        for (let i = 0; i < lines.length; i++) {
            const rawText = lines[i];
            let type;
            let isMutable = true;
            const inlineStartMatch = isInInlineData
                ? null
                : INLINE_DATA_START_REGEX.exec(rawText);
            // Cada EXEC define de nuevo el step: si llama a un PROC no hereda
            // el PGM= del step anterior.
            const execMatch = isInInlineData || rawText.startsWith(COMMENT_PREFIX)
                ? null
                : EXEC_REGEX.exec(rawText);
            if (execMatch) {
                const operands = execMatch[1];
                const programMatch = EXEC_PGM_REGEX.exec(operands);
                const procedureMatch = programMatch ? null : EXEC_PROC_REGEX.exec(operands);
                currentProgram = programMatch?.[1].toUpperCase();
                currentProcedure = procedureMatch?.[1].toUpperCase();
            }
            // Si estamos dentro de un bloque DD *, mandan los datos en línea.
            if (isInInlineData) {
                // Fin de data en línea: /* en columna 1.
                if (rawText.startsWith(INLINE_DATA_END_PREFIX)) {
                    type = types_1.JclLineType.InlineDataEnd;
                    isInInlineData = false;
                }
                else {
                    type = types_1.JclLineType.InlineData;
                }
                // Regla 2: data en línea intocable por defecto.
                isMutable = false;
            }
            // Regla 1: comentarios //* en columnas 1-3.
            else if (rawText.startsWith(COMMENT_PREFIX)) {
                type = types_1.JclLineType.Comment;
                isMutable = false;
            }
            // Inicio de data en línea: DD * o DD DATA.
            else if (inlineStartMatch) {
                type = types_1.JclLineType.InlineDataStart;
                currentInlineDd = inlineStartMatch[1]?.toUpperCase();
                // La tarjeta DD en sí es una sentencia JCL, pero por seguridad
                // el motor de reemplazo la tratará como protegida en esta fase.
                isMutable = true;
                isInInlineData = true;
            }
            else if (rawText.trim() === '') {
                type = types_1.JclLineType.Blank;
                isMutable = false;
            }
            else if (DD_STANDARD_REGEX.test(rawText)) {
                type = types_1.JclLineType.DDStatement;
            }
            else {
                type = types_1.JclLineType.JclStatement;
            }
            parsedLines.push({
                lineNumber: i,
                rawText,
                type,
                isMutable,
                execProgram: currentProgram,
                execProcedure: currentProcedure,
                inlineDataDd: currentInlineDd
            });
        }
        return parsedLines;
    }
}
exports.JclParser = JclParser;
//# sourceMappingURL=jclParser.js.map