// Shared by the packager and its independent archive inspection. A private
// file is always an error, even inside an otherwise valid runtime directory.
export const developmentOnly = /^\/src\/(?:fnox|provider-worker)\.mjs$/;
export const privateFile =
  /(?:^|\/)(?:dictionary\.seed\.json|migration-manifest\.json|(?:state|reading-words|writing-prompts)\.json(?:\.[^/]+\.tmp)?|\.env(?:\.[^/]+)?|\.DS_Store|[^/]*\.(?:enc|key|log|pem|zip|wav)|credentials[^/]*\.json|auth[^/]*\.json)$/;
