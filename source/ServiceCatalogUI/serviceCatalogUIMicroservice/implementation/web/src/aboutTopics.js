// The text of the About page. "code" marks a name from the API. In paragraphs and steps, `backticks` mark code
// and **asterisks** the name of a button. The steps have the numbers of public/authentication-diagram.svg.
// Resource topics have the same id as the resource in resources.js, where there is one.
import { RESOURCES } from './resources.js';

const ALL = ['View', 'Create', 'Edit', 'Delete'];

const TOPICS = [
  {
    id: 'component', group: 'Overview', title: 'The Service Catalog component',
    text: [
      'Service Catalog Management is component TMFC006 of the TM Forum Open Digital Architecture (ODA). It is where an organization describes the services it can deliver, so that other systems can find them and know how to configure them.',
      'A service here is what gets delivered, such as fibre access or voice. It is not the commercial offer with a price, which belongs to a product catalog. It is not a service that a customer already has either, which belongs to a service inventory.',
      'The component is an example implementation that runs on an ODA Canvas. It has three functions:',
    ],
    points: [
      ['Core', 'The Service Catalog and Service Quality Management APIs, and optionally the Process Flow API. A Model Context Protocol (MCP) server also gives AI agents access to the service catalog.'],
      ['Security', 'The User Roles and Permissions API, which says what each role may do.'],
      ['Management', 'Metrics that count each change to the catalog, and traces for monitoring.'],
    ],
    after: ['This interface is a separate application. It stores nothing itself, and reads and changes everything through the component’s APIs.'],
    diagram: {
      src: './component-diagram.svg', width: 1423, height: 706,
      alt: 'Component diagram. The component’s microservices are in the middle, the APIs it depends on are on the left, and the APIs it exposes are on the right: TMF633, TMF657, TMF701, the MCP server, metrics and TMF672.',
      caption: 'The component with its optional parts switched on. It uses the APIs on the left and exposes the ones on the right.',
    },
    link: ['TMFC006 on the TM Forum website', 'https://www.tmforum.org/oda/directory/components-map/production/TMFC006'],
  },
  {
    id: 'model', group: 'Overview', title: 'How the resources connect',
    text: ['Four resources make up a catalog, and two more describe the quality to expect:'],
    chain: ['serviceCatalog', 'serviceCategory', 'serviceCandidate', 'serviceSpecification', 'serviceLevelSpecification', 'serviceLevelObjective'],
    after: [
      'For example, a “Consumer services” catalog has a “Broadband” category. The category lists a “Fibre access” candidate, which points to the “Fibre access” specification. The specification says that a download speed must be chosen. It can also refer to a service level specification with an objective of at least 99.9% availability.',
      'Resources refer to each other by ID. One specification can therefore appear in several catalogs without being copied. Deleting a resource leaves behind any references to it.',
    ],
    see: ['map'],
  },

  {
    id: 'TMF633', group: 'TMF633', title: 'Service Catalog Management API', code: 'TMF633',
    text: [
      'The component’s main API. It holds the catalogs, how their contents are organized, and the description of each service.',
      'It also accepts import and export jobs, and tells other systems when something changes.',
    ],
    resources: ['serviceCatalog', 'serviceCategory', 'serviceCandidate', 'serviceSpecification', 'importJob', 'exportJob'],
    see: ['events'],
  },
  {
    id: 'serviceCatalog', api: 'TMF633', operations: ALL,
    text: [
      'A named collection of services that an organization offers to a group of consumers, such as its customers, its partners or its own staff. It is the top of the structure.',
      'A catalog lists its top-level categories, and reaches everything else through them.',
    ],
    attributes: {
      category: 'The top-level categories in the catalog.',
      relatedParty: 'The people and organizations involved. The one with the role Owner decides which roles can see the catalog.',
      lifecycleStatus: 'How far along the catalog is, from being planned to being obsolete.',
      validFor: 'The period in which the catalog applies.',
    },
    see: ['ownership', 'lifecycle'],
  },
  {
    id: 'serviceCategory', api: 'TMF633', operations: ALL,
    text: [
      'Groups service candidates inside a catalog, such as “Mobile” or “Broadband”. A category can contain other categories, which makes a tree.',
    ],
    attributes: {
      isRoot: 'Yes if the category is at the top of a tree.',
      parentId: 'The category that contains this one. Leave it empty for a top-level category.',
      category: 'The categories directly inside this one.',
      serviceCandidate: 'The candidates that the category lists.',
    },
    see: ['serviceCatalog', 'serviceCandidate'],
  },
  {
    id: 'serviceCandidate', api: 'TMF633', operations: ALL,
    text: [
      'Makes one service specification available in a catalog. The specification says what a service is, and the candidate says that it can be chosen, and where.',
      'Keeping the two apart means that a specification can be written before anyone can choose it, and can be listed in several places without being copied.',
    ],
    attributes: {
      serviceSpecification: 'The specification that the candidate makes available. Every candidate needs one.',
      category: 'The categories that list the candidate.',
      lifecycleStatus: 'Whether the service can be chosen yet, or still.',
    },
    see: ['serviceSpecification', 'serviceCategory'],
  },
  {
    id: 'serviceSpecification', api: 'TMF633', operations: ALL,
    text: [
      'Describes a type of service: what it is, how it can be configured and what it depends on. It works as a template, so every service created from it has the same set of characteristics.',
      'A specification can describe something that customers see, such as broadband, or something that runs underneath, such as the fibre line that carries it. It can also be a bundle of other specifications.',
    ],
    attributes: {
      specCharacteristic: 'What can be configured, such as a download speed, and the values allowed.',
      serviceSpecRelationship: 'Links to other specifications, such as the parts of a bundle, a service it depends on, or one it replaces.',
      serviceLevelSpecification: 'The quality that services of this type should meet.',
      resourceSpecification: 'The physical or software resources it needs, such as a router or a SIM.',
      featureSpecification: 'Optional features, each with its own characteristics.',
      isBundle: 'Yes if it combines several specifications.',
      relatedParty: 'The people and organizations involved, such as its owner.',
      attachment: 'Documents and pictures about it.',
    },
    see: ['characteristics', 'serviceLevelSpecification', 'lifecycle'],
  },
  {
    id: 'importJob', api: 'TMF633', operations: ['View', 'Create', 'Delete'],
    text: [
      'A request to load catalog data from a file at a URL. A job cannot be changed after it is created.',
      'This example component only records the job. It does not fetch the file, so nothing is loaded and the job never finishes.',
    ],
    attributes: {
      url: 'Where the file is.',
      path: 'The resource that the data should be loaded into.',
      contentType: 'The format of the file.',
      status: 'Not started, running, succeeded or failed.',
      errorLog: 'Why the job failed, if it did.',
    },
    see: ['exportJob'],
  },
  {
    id: 'exportJob', api: 'TMF633', operations: ['View', 'Create', 'Delete'],
    text: [
      'A request to write catalog data to a file at a URL. A job cannot be changed after it is created.',
      'This example component only records the job. It does not write the file, so the job never finishes.',
    ],
    attributes: {
      url: 'Where the file should be written.',
      query: 'Which data to include.',
      path: 'The resource to export from.',
      contentType: 'The format of the file.',
      status: 'Not started, running, succeeded or failed.',
      errorLog: 'Why the job failed, if it did.',
    },
    see: ['importJob'],
  },

  {
    id: 'TMF657', group: 'TMF657', title: 'Service Quality Management API', code: 'TMF657',
    text: [
      'Describes the quality that a service should reach. It holds the targets, and the named sets that service specifications refer to. It does not hold measurements.',
      'It checks who is calling, and applies the same permission sets as the Service Catalog API.',
    ],
    resources: ['serviceLevelObjective', 'serviceLevelSpecification'],
    see: ['ownership', 'events'],
  },
  {
    id: 'serviceLevelObjective', api: 'TMF657', operations: ALL,
    text: ['One target for one measured parameter, such as “availability of at least 99.9% each month”.'],
    attributes: {
      serviceLevelObjectiveParameter: 'What is measured, such as availability or latency.',
      conformanceTarget: 'The value that decides whether the objective is met.',
      conformanceComparator: 'Whether the objective is broken by being above or below the target.',
      conformancePeriod: 'The period in which the target is measured.',
      thresholdTarget: 'The value at which to give a warning.',
      toleranceTarget: 'How far from the target is still acceptable.',
      serviceLevelObjectiveConsequence: 'What should happen when the objective is not met.',
    },
    see: ['serviceLevelSpecification'],
  },
  {
    id: 'serviceLevelSpecification', api: 'TMF657', operations: ALL,
    text: [
      'A named set of service level objectives, such as “Gold”. Service specifications refer to it, so the same promise can be reused for many services.',
    ],
    attributes: {
      relatedServiceLevelObjective: 'The objectives in the set.',
      validFor: 'The period in which it applies.',
    },
    see: ['serviceLevelObjective', 'serviceSpecification'],
  },

  {
    id: 'TMF672', group: 'TMF672', title: 'User Roles and Permissions API', code: 'TMF672',
    text: [
      'Says what each role may do in the component. The people who hold a role are managed in the Canvas’s identity provider, and not here.',
      'The component applies these permissions only when it is installed with `security.authorization.mode` set to `enforce`. Otherwise anyone who can reach its APIs can use them.',
    ],
    resources: ['permissionSpecificationSet'],
    see: ['authentication', 'ownership', 'events'],
  },
  {
    id: 'permissionSpecificationSet', title: 'Permission sets', api: 'TMF672', operations: ALL,
    text: [
      'Everything that one role may do. When a set is created, the Canvas creates a role with the same name at the identity provider, which can then be given to people.',
      'Each permission in the set is a permission specification. It names a function, which is usually a type of resource, and an action, which is read, or read and write. Permissions on catalogs and everything in them, including service levels, also say which organizations’ catalogs they cover.',
      'When permissions are applied, only the component’s administrator role can change these sets. Everyone else can see the sets of their own roles, unless they have been given permission to see them all. Someone with several roles has the permissions of all of them.',
    ],
    attributes: {
      involvementRole: 'The role that the set applies to. Keep it the same as the name.',
      permissionSpecification: 'The permissions in the set.',
    },
    see: ['ownership'],
  },

  {
    id: 'TMF701', group: 'Optional: TMF701', title: 'Process Flow Management API', code: 'TMF701',
    text: [
      'Follows the steps of a business process, such as approving a new service.',
      'It is off unless the component is installed with `processflow.enabled=true`. This interface has no pages for it.',
    ],
    resources: ['processFlow', 'taskFlow'],
    see: ['events'],
  },
  {
    id: 'processFlow', title: 'Process flows', api: 'TMF701', operations: ['View', 'Create', 'Delete'],
    text: ['One run of a business process. It is made up of task flows.'],
    attributes: {
      processFlowSpecification: 'The kind of process that is running.',
      state: 'Active, on hold, cancelled or completed.',
      taskFlow: 'The tasks in the process.',
      relatedEntity: 'What the process is about, such as a service specification.',
    },
    see: ['taskFlow'],
  },
  {
    id: 'taskFlow', title: 'Task flows', api: 'TMF701', operations: ['View', 'Edit'],
    text: ['One step of a process flow. A task flow belongs to its process flow, so the API cannot create or delete one by itself.'],
    attributes: {
      taskFlowSpecification: 'The kind of task.',
      state: 'New, active, on hold, cancelled or completed.',
      isMandatory: 'Whether the task has to be done.',
      priority: 'How urgent the task is.',
      taskFlowRelationship: 'Links to other tasks, such as the one that comes before it.',
    },
    see: ['processFlow'],
  },

  {
    id: 'authentication', group: 'Authentication', title: 'How authentication works',
    text: [
      'Authentication is how the component knows who is calling it. You prove who you are to an identity provider, which gives this interface an access token for you. The component checks that token on every call and returns only what your roles allow. Both sign-in and the checks have to be switched on.',
      'The access token never reaches your browser. Four parties take part:',
    ],
    points: [
      ['Your browser', 'Shows the pages. It holds a cookie that identifies your session, and nothing that the component would accept.'],
      ['This interface', 'Its server signs you in, keeps your tokens in memory, and adds your access token to each call to the component.'],
      ['Identity provider', 'The system that people sign in to, such as Keycloak or Microsoft Entra ID. It holds the accounts and the roles that each person has, checks passwords and issues tokens.'],
      ['The component', 'Checks each token itself, without relying on this interface. It then looks up what the roles in the token may do.'],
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
        'The identity provider returns an access token for calling the component, a refresh token for getting new ones, and an ID token that says who you are. The interface keeps all three.',
        'Your browser gets a cookie with a random session ID. Scripts on the page cannot read it.',
      ],
    },
    after: [
      'The interface can also require a role before it lets you in. That role opens the interface only, and gives no access to the catalog.',
      'On an ODA Canvas, the identity provider has two clients for this interface. You sign in through the one whose name ends in `-ui`. The other is the interface’s own identity. It holds the role that opens the interface, and connects the interface to the component, but the interface never uses it to call it for you.',
    ],
  },
  {
    id: 'tokenChecks', group: 'Authentication', title: 'How each call is checked',
    text: ['These steps happen each time that a page reads or changes something:'],
    steps: {
      first: 8,
      list: [
        'Your browser sends the request to the interface, with the cookie.',
        'The interface finds your session and passes the request to the component with your access token.',
        'The component needs the identity provider’s public keys to check tokens. It fetches them when it does not have them, and keeps them for a while.',
        'It checks that the identity provider signed the token, that the token is meant for this component and that it has not expired. It then looks up the permission sets of your roles, and which organizations they cover.',
        'It answers with only the resources that your roles cover.',
        'The interface passes the answer to your browser.',
      ],
    },
    after: [
      'The interface also asks each API what your token allows, and hides the menus and buttons that would not work. It stops a call that your role does not allow before sending it.',
      'When the component refuses a call, the status says why:',
    ],
    outcomes: [
      ['401', 'There is no token, or it is not valid or has expired. A component also answers this when you have no role in it, because the identity provider can leave it out of your token. The interface shows that as having no permission.'],
      ['403', 'The token is good, but none of your roles allows this. The interface shows that as having no permission, and not as an error.'],
      ['404', 'The resource does not exist, or it belongs to an organization that your roles do not cover.'],
      ['503', 'The component could not read the keys or the permission sets, so it refuses the call.'],
    ],
    see: ['permissionSpecificationSet', 'ownership', 'log'],
  },
  {
    id: 'stayingSignedIn', group: 'Authentication', title: 'Staying signed in',
    text: ['An access token lasts for a short time, often a few minutes, so that a leaked one is soon useless. The interface replaces it without asking you to sign in again:'],
    steps: {
      first: 14,
      list: [
        'When you make a call with less than 30 seconds left on the access token, the interface first sends the refresh token to the identity provider. It does the same if the component refuses an expired token, and then repeats the call.',
        'The identity provider returns new tokens, with any change to your roles.',
      ],
    },
    after: [
      'If the identity provider refuses, for example because you have been away for longer than the refresh token lasts, your session ends and you sign in again.',
      '**Sign out** deletes the tokens from the interface and ends your session at the identity provider, if it supports that.',
      'The API log shows these steps as they happen. Turn on **Let tokens expire** there to see the component refuse an old token.',
    ],
    see: ['log'],
  },
  {
    id: 'authenticationSetup', group: 'Authentication', title: 'What has to be switched on',
    text: ['The component and this interface are installed separately, and each has its own setting. Use them together:'],
    points: [
      ['Token checks', 'The component refuses calls without a good token only when it is installed with `security.authorization.mode` set to `enforce`. With `log` it writes down what it would refuse. With `off`, the default, it checks nothing.'],
      ['Sign-in', 'On an ODA Canvas that supports the `ExposedUI` resource, the Canvas sets up sign-in for the interface and registers it at the identity provider. Elsewhere, sign-in is on when `signIn.issuer` is set. Without it nobody signs in, and there is no API log.'],
    ],
    after: [
      'Other systems call the component’s APIs in the same way, with an access token of their own from the identity provider. The MCP server passes on the token of the AI agent that calls it.',
      'The optional Process Flow API does not check tokens. Anyone can subscribe to the events of the User Roles and Permissions API without one, because the Canvas does so.',
    ],
    see: ['TMF672'],
  },

  {
    id: 'characteristics', group: 'Ideas used throughout', title: 'Characteristics',
    text: ['A characteristic is one thing that can be configured in a service, such as its download speed. The specification defines the characteristic, and each service created from it has its own value.'],
    points: [
      ['Type of value', 'The kind of value, such as text or a number.'],
      ['Allowed values', 'The values or the range that can be chosen, with the default and the unit. A value on its own is the only one possible.'],
      ['Number of values', 'How many values are needed. A minimum of 1 makes the characteristic required, and 0 makes it optional. The API calls these the minimum and maximum cardinality. Nothing is shown when exactly one value is needed, which is the usual case.'],
      ['Not configurable', 'Shown if the value is fixed or follows from something else.'],
      ['Pattern', 'A pattern that the value has to match, written as a regular expression.'],
    ],
    see: ['serviceSpecification'],
  },
  {
    id: 'lifecycle', group: 'Ideas used throughout', title: 'Lifecycle status',
    text: ['Shows how far along a catalog, category, candidate or specification is. These are the usual values. The component accepts any text, and does not change what it allows because of the status.'],
    points: [
      ['In study', 'The idea is being considered.'],
      ['In design', 'It is being defined.'],
      ['In test', 'It is being tried out.'],
      ['Rejected', 'It did not pass its tests, and will not be used.'],
      ['Active', 'It has passed its tests and is ready to be launched.'],
      ['Launched', 'It is available.'],
      ['Retired', 'It is closed to new customers. Existing customers may still have it.'],
      ['Obsolete', 'Nobody uses it any more, so it can be removed.'],
    ],
  },
  {
    id: 'ownership', group: 'Ideas used throughout', title: 'Owners and access',
    text: [
      'A catalog belongs to an organization. The owner is the related party with the role Owner and the referred type Organization.',
      'The categories, candidates and specifications in a catalog belong to the same organization. A specification can also name its own owner.',
      'A service level specification belongs to the organizations whose service specifications refer to it, and so do its objectives. Until one does, it belongs to the organization of the role that created it.',
      'A role covers all organizations or only some of them. When the component applies permissions, it leaves out everything that belongs to an organization the role does not cover. If you expected to see something that is missing here, this is the likely reason.',
    ],
    see: ['authentication', 'permissionSpecificationSet', 'serviceCatalog'],
  },
  {
    id: 'events', group: 'Ideas used throughout', title: 'Events',
    text: [
      'Each API can tell other systems when a resource is created, changed or deleted. A system subscribes by giving a callback URL to the API’s `/hub` resource, and the API then sends each event to that URL.',
      'The component uses this itself: its metrics count the events of the Service Catalog API. The ODA Canvas uses the events of the User Roles and Permissions API to create roles. Import and export jobs have no events.',
      'This interface has no page for subscriptions.',
    ],
  },
  {
    id: 'map', group: 'This interface', title: 'Catalog map',
    text: [
      'Draws catalogs, categories, candidates and specifications side by side, with a line for each link between them. Select one to trace what it contains and where it is used.',
      'A resource with no lines is not linked to anything else on the map.',
    ],
    see: ['model'],
  },
  {
    id: 'log', group: 'This interface', title: 'API log',
    text: [
      'Lists the calls that this interface makes for you to the component and to the identity provider, with the result of each. It shows how your sign-in token is issued, used, renewed and rejected. Point at the time left on the token to see what the token says about you.',
      'It is available when the interface is set up with sign-in. Open it from the menu, under your name.',
    ],
    see: ['authentication', 'ownership'],
  },
];

/** Every topic in reading order. A resource is in the same group as its API. */
export const ABOUT = TOPICS.map((topic) => ({
  ...topic,
  group: topic.group || TOPICS.find(({ id }) => id === topic.api).group,
  title: topic.title || RESOURCES[topic.id].many,
}));

export const topicOf = (id) => ABOUT.find((topic) => topic.id === id);

/** The topic that explains an attribute, for the ones that are more than a plain value. */
export const ATTRIBUTE_TOPICS = {
  category: 'serviceCategory',
  parentId: 'serviceCategory',
  serviceCandidate: 'serviceCandidate',
  serviceSpecification: 'serviceSpecification',
  serviceSpecRelationship: 'serviceSpecification',
  specCharacteristic: 'characteristics',
  serviceLevelSpecification: 'serviceLevelSpecification',
  relatedServiceLevelObjective: 'serviceLevelObjective',
  lifecycleStatus: 'lifecycle',
  relatedParty: 'ownership',
  permissionSpecification: 'permissionSpecificationSet',
};
