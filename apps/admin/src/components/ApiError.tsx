import { Feedback } from './Feedback';

export function ApiError({ message }: { message: string }) {
  return (
    <div className="bg-surface-card shadow-card rounded-lg p-4">
      <Feedback kind="error">{message}</Feedback>
    </div>
  );
}
