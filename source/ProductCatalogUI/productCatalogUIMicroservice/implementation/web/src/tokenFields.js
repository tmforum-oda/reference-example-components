// What each field of an access token means, for the token details in the API log. "header" fields are
// about the token's format. The rest are claims, from the OpenID Connect and JWT standards, and some that only certain identity providers use.
const HEADER = {
  alg: 'Algorithm. How the token is signed. RS256 is an RSA signature: the identity provider signs with a private key, and anyone can check it with the public key.',
  typ: 'Type. What kind of object this is. JWT is a JSON Web Token.',
  kid: 'Key ID. Which of the identity provider’s keys signed the token, so that a component knows which public key to check it with.',
};

const CLAIMS = {
  exp: 'Expiration time. The token is no longer valid after this. Counted in seconds since the start of 1970.',
  iat: 'Issued at. When the identity provider made the token.',
  nbf: 'Not before. The token is not valid until this time.',
  auth_time: 'Authentication time. When you signed in. It stays the same when the token is renewed.',
  jti: 'JWT ID. A unique ID for this token.',
  iss: 'Issuer. The identity provider that made the token. A component only accepts issuers that it is set up to trust.',
  aud: 'Audience. Who the token is meant for. A component that checks tokens refuses one that does not name it here.',
  sub: 'Subject. The identity provider’s ID for you. It does not change if your user name does.',
  typ: 'Type. What the token is for. Bearer means that it is an access token, which gives access to whoever holds it.',
  azp: 'Authorized party. The client that asked for the token, which is this interface.',
  nonce: 'Number used once. A random value from the start of your sign-in, which shows that the token belongs to it.',
  session_state: 'Session state. The ID of your sign-in session. Older versions of Keycloak use it besides “sid”.',
  sid: 'Session ID. Your sign-in session at the identity provider. The tokens of one session share it.',
  acr: 'Authentication context class reference. How strongly you were identified. The identity provider decides what the values mean. In Keycloak, 1 usually means that you just signed in, and 0 that an earlier sign-in was used.',
  amr: 'Authentication methods references. How you proved who you are, such as with a password.',
  at_hash: 'Access token hash. Ties an ID token to the access token that came with it.',
  'allowed-origins': 'Allowed origins. The web addresses whose pages may use this token from a browser.',
  realm_access: 'Realm access. Only Keycloak uses this: your roles that apply to the whole realm.',
  resource_access: 'Resource access. Only Keycloak uses this: your roles on each client. The roles under a component’s name decide what you can see and change in it, if it checks them.',
  authorization: 'Authorization. Only Keycloak uses this: permissions that its own authorization service granted.',
  scope: 'Scope. The kinds of information that the interface asked for, such as your profile and email address.',
  name: 'Your full name.',
  preferred_username: 'Preferred user name. The name that you sign in with. It can change, so “sub” is what identifies you.',
  given_name: 'Your first name.',
  family_name: 'Your last name.',
  middle_name: 'Your middle name.',
  nickname: 'Your nickname.',
  email: 'Your email address.',
  email_verified: 'Whether the identity provider has checked that the email address is yours.',
  locale: 'The language that you prefer.',
  groups: 'The groups that you are in.',
  organization: 'The organizations that you belong to.',
};

const has = (fields, name) => (Object.hasOwn(fields, name) ? fields[name] : undefined);
const OTHER = 'This is not a standard field. It was probably added by the identity provider or its settings.';

export const describeHeader = (name) => has(HEADER, name) || OTHER;
export const describeClaim = (name) => has(CLAIMS, name) || OTHER;
