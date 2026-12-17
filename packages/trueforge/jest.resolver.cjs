/**
 * Jest resolves with CommonJS conditions, so packages that export only an `import` condition (the Chat SDK
 * and its dependencies) cannot be found. Retry those with `import`; the swc transform compiles them to CommonJS.
 */
module.exports = (request, options) => {
  try {
    return options.defaultResolver(request, options);
  } catch (error) {
    try {
      return options.defaultResolver(request, { ...options, conditions: [...(options.conditions ?? []), 'import'] });
    } catch {
      throw error;
    }
  }
};
