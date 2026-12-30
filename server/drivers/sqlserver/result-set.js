export function resultColumnNames(columns) {
  const used = new Set();
  return columns.map(({ name }, index) => {
    const base = name || `Unnamed column ${index + 1}`;
    let unique = base;
    for (let suffix = 2; used.has(unique); suffix++) {
      unique = `${base} (${suffix})`;
    }
    used.add(unique);
    return unique;
  });
}

export function formatResultSet(
  { rows, columns, incomplete },
  convert = (value) => value
) {
  const columnNames = resultColumnNames(columns);
  return {
    columnNames,
    incomplete,
    rows: rows.map((row) =>
      Object.fromEntries(
        columnNames.map((name, index) => [
          name,
          convert(row[index], columns[index]),
        ])
      )
    ),
  };
}
