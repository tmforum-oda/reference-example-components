// The text of the help page. The topics about the components, APIs and resources come from ui.config.json.
// The rest is the same for every interface. In paragraphs and steps, `backticks` mark code and **asterisks**
// the name of a button. The steps have the numbers of public/authentication-diagram.svg.
import config from '../../ui.config.json';
import { APIS, COMPONENTS, MAP_COLUMNS, RESOURCES, TITLE, refTarget } from './resources.js';

const NAMES = { GET: 'View', POST: 'Create', PATCH: 'Edit', DELETE: 'Delete' };
const paragraphs = (text) => [].concat(text || []);
const checking = COMPONENTS.filter(({ accessControl }) => accessControl).map(({ title }) => title);
const open = COMPONENTS.filter(({ accessControl }) => !accessControl).map(({ title }) => title);
const list = (names) => new Intl.ListFormat('en').format(names);

const accessText = [
  checking.length && `${list(checking)} can check tokens. ${checking.length > 1 ? 'Each does' : 'It does'} so only when installed with \`security.authorization.mode\` set to \`enforce\`.`,
  open.length && `${list(open)} ${open.length > 1 ? 'do' : 'does'} not check tokens. Everyone who may open this interface can see and change everything there, and so can anything else that reaches ${open.length > 1 ? 'their' : 'its'} APIs.`,
].filter(Boolean);

const TOPICS = [
  {
    id: 'interface', group: 'Overview', title: `The ${TITLE} interface`,
    text: paragraphs(config.about),
    points: COMPONENTS.map(({ title, code, about }) => [code ? `${title} (${code})` : title, about]),
    after: ['This interface is a separate application. It stores nothing itself, and reads and changes everything through the components’ TM Forum Open APIs.'],
  },
  ...(MAP_COLUMNS.length ? [{
    id: 'model', group: 'Overview', title: 'How the resources connect',
    text: ['Resources refer to each other by ID, also when they are in different components:'],
    chain: MAP_COLUMNS,
    after: ['Deleting a resource leaves behind any references to it. The page of a resource lists what refers to it.'],
    see: ['map'],
  }] : []),

  ...Object.values(APIS).flatMap((api) => [
    {
      id: api.key, group: api.component.title, title: api.title, code: api.id,
      text: paragraphs(api.about), resources: api.resources.map(({ type }) => type),
    },
    ...api.resources.map(({ type, definition, about, help, operations, attributes }) => ({
      id: type, api: api.key, definition, operations: operations.map((operation) => NAMES[operation]), attributes,
      text: [about, ...paragraphs(help)],
    })),
  ]),
  ...(config.topics || []),

  {
    id: 'authentication', group: 'Authentication', title: 'How authentication works',
    text: [
      'Authentication is how a component knows who is calling it. You prove who you are to an identity provider, which gives this interface an access token for you. A component that checks tokens returns only what your roles allow.',
      'The access token never reaches your browser. Four parties take part:',
    ],
    points: [
      ['Your browser', 'Shows the pages. It holds a cookie that identifies your session, and nothing that a component would accept.'],
      ['This interface', 'Its server signs you in, keeps your tokens in memory, and adds your access token to each call to a component.'],
      ['Identity provider', 'The system that people sign in to, such as Keycloak or Microsoft Entra ID. It holds the accounts and the roles that each person has, checks passwords and issues tokens.'],
      ['The component', 'If it checks tokens, it does so itself, without relying on this interface. It then looks up what the roles in the token may do.'],
    ],
    diagram: {
      src: './authentication-diagram.svg', width: 736, height: 1022,
      alt: 'Sequence diagram in three parts, between your browser, this interface, the identity provider and the component. The numbered steps under Signing in, How each call is checked and Staying signed in describe it in words.',
      caption: 'The steps have the same numbers in the topics below. Dashed lines are answers.',
    },
    see: ['authenticationSetup'],
  },
  {
    id: 'signingIn', group: 'Authentication', title: 'Signing in',
    text: ['The interface uses the OpenID Connect authorization code flow with PKCE, so your password goes only to the identity provider.'],
    steps: {
      first: 1,
      list: [
        'You select **Sign in**.',
        'The interface sends your browser to the identity provider, which asks for your password unless you are already signed in there. The interface keeps a random secret and sends along only its hash.',
        'The identity provider sends your browser back with a code that works once and only for a short time.',
        'Your browser passes the code on to the interface.',
        'The interface sends the code to the identity provider, with the secret from step 2. This proves that it started the sign-in, so a stolen code is useless.',
        'The identity provider returns an access token for calling the components, a refresh token for getting new ones, and an ID token that says who you are. The interface keeps all three.',
        'Your browser gets a cookie with a random session ID. Scripts on the page cannot read it.',
      ],
    },
    after: [
      'The interface can also require a role before it lets you in. That role opens the interface only.',
      'On an ODA Canvas, the identity provider has two clients for this interface. You sign in through the one whose name ends in `-ui`. The other is the interface’s own identity. It holds the role that opens the interface, and connects the interface to the components, but the interface never uses it to call them for you.',
    ],
  },
  {
    id: 'tokenChecks', group: 'Authentication', title: 'How each call is checked',
    text: ['These steps happen each time that a page reads or changes something in a component that checks tokens:'],
    steps: {
      first: 8,
      list: [
        'Your browser sends the request to the interface, with the cookie.',
        'The interface finds your session and passes the request to the component with your access token.',
        'The component needs the identity provider’s public keys to check tokens. It fetches them when it does not have them, and keeps them for a while.',
        'It checks that the identity provider signed the token, that the token is meant for this component and that it has not expired. It then looks up what your roles allow.',
        'It answers with only the resources that your roles cover.',
        'The interface passes the answer to your browser.',
      ],
    },
    after: [
      'The interface also asks each API what your token allows, and hides the menus and buttons that would not work. It stops a call that your role does not allow before sending it.',
      'When a component refuses a call, the status says why:',
    ],
    outcomes: [
      ['401', 'There is no token, or it is not valid or has expired. A component also answers this when you have no role in it, because the identity provider can leave it out of your token. The interface shows that as having no permission.'],
      ['403', 'The token is good, but none of your roles allows this. The interface shows that as having no permission, and not as an error.'],
      ['404', 'The resource does not exist, or your roles do not cover it.'],
      ['503', 'The component could not read the keys or the permissions, so it refuses the call.'],
    ],
    see: ['authenticationSetup', 'log'],
  },
  {
    id: 'stayingSignedIn', group: 'Authentication', title: 'Staying signed in',
    text: ['An access token lasts for a short time, often a few minutes, so that a leaked one is soon useless. The interface replaces it without asking you to sign in again:'],
    steps: {
      first: 14,
      list: [
        'When you make a call with less than 30 seconds left on the access token, the interface first sends the refresh token to the identity provider. It does the same if a component refuses an expired token, and then repeats the call.',
        'The identity provider returns new tokens, with any change to your roles.',
      ],
    },
    after: [
      'If the identity provider refuses, for example because you have been away for longer than the refresh token lasts, your session ends and you sign in again.',
      '**Sign out** deletes the tokens from the interface and ends your session at the identity provider, if it supports that.',
    ],
    see: ['log'],
  },
  {
    id: 'authenticationSetup', group: 'Authentication', title: 'What has to be switched on',
    text: ['The components and this interface are installed separately, and each has its own setting.', ...accessText],
    points: [
      ['Sign-in', 'On an ODA Canvas that supports the `ExposedUI` resource, the Canvas sets up sign-in for the interface and registers it at the identity provider. Elsewhere, sign-in is on when `signIn.issuer` is set. Without it nobody signs in, and there is no API log.'],
    ],
  },

  ...(MAP_COLUMNS.length ? [{
    id: 'map', group: 'This interface', title: 'Map',
    text: [
      'Draws the resources side by side, with a line for each link between them. Select one to trace everything that it is linked to.',
      'A resource with no lines is not linked to anything else on the map.',
    ],
    see: ['model'],
  }] : []),
  {
    id: 'log', group: 'This interface', title: 'API log',
    text: [
      'Lists the calls that this interface makes for you to the components and to the identity provider, with the result of each. It shows how your sign-in token is issued, used, renewed and rejected. Point at the time left on the token to see what the token says about you.',
      'It is available when the interface is set up with sign-in. Open it from the menu, under your name.',
    ],
    see: ['authentication'],
  },
];

/** Every topic in reading order. A resource is in the same group as its API. */
export const ABOUT = TOPICS.map((topic) => ({
  ...topic,
  group: topic.group || TOPICS.find(({ id }) => id === topic.api).group,
  title: topic.title || RESOURCES[topic.id].many,
}));

export const topicOf = (id) => ABOUT.find((topic) => topic.id === id);

/** The topic that explains an attribute: one that ui.config.json names, or the resource that it is named after,
 * unless it is plain text: the `category` of an order is not a Category of the catalog. */
export function attributeTopic(name, api, isText) {
  const topic = config.attributeTopics?.[name];
  return topic || (isText ? undefined : refTarget(`${name[0].toUpperCase()}${name.slice(1)}Ref`, api));
}
