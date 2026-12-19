async function resolveRepository(repository) {
  if (repository) {
    return repository;
  }

  const { default: defaultNotificationRepository } = await import(
    "./notificationRepository.js"
  );
  return defaultNotificationRepository;
}

export function createNotificationService({ repository } = {}) {
  return Object.freeze({
    async recordNotification(notification) {
      const repositoryImpl = await resolveRepository(repository);

      if (typeof repositoryImpl?.createNotification !== "function") {
        throw new TypeError(
          "A notification repository with createNotification() is required.",
        );
      }

      const createdNotification =
        await repositoryImpl.createNotification(notification);

      return {
        status: "created",
        notification: createdNotification,
      };
    },
  });
}

export const defaultNotificationService = createNotificationService();

export function recordNotification(notification) {
  return defaultNotificationService.recordNotification(notification);
}
