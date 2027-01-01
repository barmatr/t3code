interface WrappedEnvironment {
  readonly serverConfig: {
    readonly environment: { readonly capabilities: { readonly wrappedHistory?: boolean } };
  } | null;
}

export function anyServerAnswersWrapped(environments: Iterable<WrappedEnvironment>) {
  for (const { serverConfig } of environments) {
    if (serverConfig?.environment.capabilities.wrappedHistory === true) return true;
  }
  return false;
}
