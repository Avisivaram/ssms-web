export const quoteIdentifier = (name) => `[${name.replace(/]/g, ']]')}]`;
export const unicodeLiteral = (value) => `N'${value.replace(/'/g, "''")}'`;
