// Prepares openapi.json for the TypeScript generator without changing the
// committed spec. The generator flattens `anyOf` unions into one object with
// every field required, so tagged unions are rewritten as `oneOf` with a
// `type` discriminator and named variants.
import { readFile, writeFile } from "node:fs/promises";

const [input = "openapi.json", output = ".openapi.generated.json"] =
  process.argv.slice(2);
const spec = JSON.parse(await readFile(input, "utf8"));
const schemas = spec.components?.schemas ?? {};

// The generator emits both selectors as optional fields, losing the oneOf
// constraint. Keep it on the flattened method arguments in the API template.
const updateFlag = spec.paths["/apps/{appId}/flags"]?.patch;
if (updateFlag?.operationId === "updateFlag") {
  updateFlag["x-flag-selector"] = true;
}

const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

for (const [name, schema] of Object.entries({ ...schemas })) {
  const variants = schema.anyOf ?? schema.oneOf;
  if (!Array.isArray(variants) || variants.length < 2) continue;
  const tags = variants.map((v) => v.properties?.type?.const);
  if (tags.some((tag) => typeof tag !== "string")) continue;
  if (new Set(tags).size !== tags.length) continue;

  const mapping = {};
  const oneOf = variants.map((variant, i) => {
    const variantName = `${name}${capitalize(tags[i])}`;
    const { const: tag, ...typeSchema } = variant.properties.type;
    schemas[variantName] = {
      ...variant,
      properties: {
        ...variant.properties,
        type: { ...typeSchema, enum: [tag] },
      },
    };
    const ref = `#/components/schemas/${variantName}`;
    mapping[tags[i]] = ref;
    return { $ref: ref };
  });
  const { anyOf: _anyOf, oneOf: _oneOf, ...rest } = schema;
  schemas[name] = {
    ...rest,
    oneOf,
    discriminator: { propertyName: "type", mapping },
  };
}

await writeFile(output, `${JSON.stringify(spec, null, 2)}\n`);
