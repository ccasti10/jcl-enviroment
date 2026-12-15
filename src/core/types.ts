export enum JclLineType {
    Comment,        // //*
    InlineDataStart,// DD * o DD DATA
    InlineData,     // Data entre DD * y /*
    InlineDataEnd,  // /*
    JclStatement,   // JOB, EXEC, etc.
    DDStatement,    // DD estándar
    Blank,
    Unknown
}

export interface ParsedLine {
    lineNumber: number;
    rawText: string;
    type: JclLineType;
    isMutable: boolean;
    /** PGM= del step vigente; undefined si el step llama a un PROC. */
    execProgram?: string;
    /** PROC que llama el step vigente (EXEC NOMBRE o EXEC PROC=NOMBRE). */
    execProcedure?: string;
    /** Nombre del DD del bloque de data en línea vigente (SYSIN, SYSTSIN, ...). */
    inlineDataDd?: string;
}