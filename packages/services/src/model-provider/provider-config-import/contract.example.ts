import type { ParseProviderConfigYaml } from "./contract.js";

export function exampleProviderConfigImport(parse: ParseProviderConfigYaml) {
  return parse(`
name: Example
api:
  type: openai-responses
  baseUrl: https://api.example.com/v1
models:
  - example-model
`);
}
