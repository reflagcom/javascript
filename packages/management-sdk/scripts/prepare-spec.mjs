// Prepares openapi.json for the TypeScript generator without changing the
// committed spec. The generator flattens `anyOf` unions into one object with
// every field required, so tagged unions are rewritten as `oneOf` with a
// `type` discriminator and named variants.
import { readFile, writeFile } from "node:fs/promises";

const [input = "openapi.json", output = ".openapi.generated.json"] =
  process.argv.slice(2);
const spec = JSON.parse(await readFile(input, "utf8"));
const schemas = spec.components?.schemas ?? {};

// Keep UpdateFlagRequest and its JSON helpers limited to editable fields so
// spreading an update cannot overwrite a caller's selector. The API template
// enforces the exclusive choice and adds the selector to the wire body.
const updateFlag = spec.paths["/apps/{appId}/flags"]?.patch;
if (updateFlag?.operationId === "updateFlag") {
  const schema = updateFlag.requestBody.content["application/json"].schema;
  delete schema.properties.flagId;
  delete schema.properties.flagKey;
  delete schema.oneOf;
  schema.minProperties = 1;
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
