// Builds the copyable Scripting-extension script from the same two source
// files the page runs, so the script and the page can never drift apart.
// Definitions go first: classes and consts are not hoisted the way functions are.

const strip = (src) => src
  .replace(/^import .*\n/gm, '')
  .replace(/^\/\/.*\n/gm, '')
  .replace(/^export /gm, '')
  .trim();

export function buildScript(formulaSource, deadOptionsSource) {
  return `// Dead option finder. Paste into a Scripting extension.
// It reads the base schema through Airtable's metadata API, so it asks for a
// personal access token with the schema.bases:read scope.

${strip(formulaSource)}

${strip(deadOptionsSource)}

const token = await input.textAsync('Personal access token (schema.bases:read)');
const response = await remoteFetchAsync(
  \`https://api.airtable.com/v0/meta/bases/\${base.id}/tables\`,
  { headers: { Authorization: \`Bearer \${token}\` } }
);
if (!response.ok) throw new Error('Airtable did not return the schema. Check the token and its scope.');
const { tables } = await response.json();
const { comparisons, unread } = findDeadOptions(tables);
const dead = comparisons.filter((c) => !c.exists);
output.markdown(dead.length ? \`## \${dead.length} formula comparison(s) name an option that is not on the list\` : '## Every option name in a formula exists');
output.table(dead.map((c) => ({
  Table: c.table, Formula: c.field, Compares: c.comparesField, Test: c.op,
  'Text that is not an option': c.text,
  Effect: c.verdict === 'never' ? 'never true' : 'true on every row',
})));
if (unread.length) {
  output.markdown(\`\${unread.length} formula(s) could not be read, so they are unchecked:\`);
  output.table(unread.map((u) => ({ Table: u.table, Formula: u.field, Why: u.reason })));
}
`;
}
