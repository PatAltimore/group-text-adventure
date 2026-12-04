// Stand-in for the `cloudflare:workers` module, which only exists in workerd.
export class DurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
}
