// Match the backend's Unicode character count without modifying the password.
export const ACCOUNT_PASSWORD_MIN_LENGTH = 8
export const ACCOUNT_PASSWORD_MAX_LENGTH = 128

export function countPasswordCharacters(password: string): number {
  return [...password].length
}
