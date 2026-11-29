export function isDeploymentFeatureAvailable(options, feature, isAdmin = false) {
  if (!feature) return true;
  if (options.loading || options.unavailable) return false;
  return options.features?.[feature] === true &&
    (isAdmin || !options.administratorFeatures?.includes(feature));
}

export function resolveSettingsTab(sections, requestedTab) {
  return sections.find(section => section.id === requestedTab)?.id ?? sections[0].id;
}
