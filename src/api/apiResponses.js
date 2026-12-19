export function formatValidationIssues(error) {
  return error.issues.map((issue) => ({
    stage: "validation",
    path: issue.path.join(".") || "body",
    code: issue.code ?? "invalid",
    message: issue.message ?? "Invalid value.",
  }));
}

export function createErrorResponse(code, message, errors) {
  const response = {
    success: false,
    error: {
      code,
      message,
    },
  };

  if (Array.isArray(errors) && errors.length > 0) {
    response.errors = errors;
  }

  return response;
}
