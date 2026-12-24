/** Aceita apenas caminhos internos, para não virar redirecionamento aberto. */
export function safeNext(value: string | string[] | undefined): string {
  return typeof value === "string" && /^\/(?![/\\])/.test(value) ? value : "/";
}
