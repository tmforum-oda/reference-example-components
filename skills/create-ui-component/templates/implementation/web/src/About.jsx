import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ABOUT, topicOf } from './aboutTopics.js';
import { useAccess, useConfig } from './api.js';
import { RESOURCES, TITLE, label } from './resources.js';
import { paths } from './router.js';

const OpenAbout = createContext(() => {});
export const useAbout = () => useContext(OpenAbout);

/** Lets everything inside it open the About page, which appears on top of the current page. */
export function AboutProvider({ children }) {
  const [topic, setTopic] = useState(null);
  return (
    <OpenAbout value={setTopic}>
      {children}
      {topic && <About topic={topic} onClose={() => setTopic(null)} />}
    </OpenAbout>
  );
}

/** A small button next to a title, which opens the About page at the topic that explains it. */
export function AboutLink({ topic }) {
  const open = useAbout();
  if (!topic) return null;
  const name = `About: ${topicOf(topic).title}`;
  return <button type="button" className="about-link" aria-label={name} title={name} onClick={() => open(topic)}>?</button>;
}

function About({ topic: first, onClose }) {
  const dialog = useRef(null);
  const body = useRef(null);
  const contents = useRef(null);
  const [current, setCurrent] = useState(first);

  function goTo(id) {
    const section = body.current.querySelector(`[data-topic="${id}"]`);
    body.current.scrollTop = section.offsetTop + 1; // past the line above it
    section.querySelector('h3').focus({ preventScroll: true });
    setCurrent(id);
  }

  // A layout effect, so that the dialog closes before it is removed and gives the focus back.
  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    goTo(first);
    return () => element.close();
  }, [first]);

  useEffect(() => {
    contents.current.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  function onScroll() {
    const passed = [...body.current.querySelectorAll('[data-topic]')].filter((s) => s.offsetTop <= body.current.scrollTop + 48);
    setCurrent((passed.at(-1) || body.current.querySelector('[data-topic]')).dataset.topic);
  }

  const groups = [...new Set(ABOUT.map(({ group }) => group))];
  return (
    <dialog ref={dialog} className="about" aria-labelledby="about-title" onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
      <div className="about-frame">
        <header>
          <h2 id="about-title">About {TITLE}</h2>
          <button type="button" onClick={onClose}>Close</button>
        </header>
        <nav aria-label="Topics" ref={contents}>
          {groups.map((group) => (
            <section key={group}>
              <h3>{group}</h3>
              <ul>
                {ABOUT.filter((topic) => topic.group === group).map(({ id, title, api }) => (
                  <li key={id} className={api && 'about-resource'}>
                    <button type="button" aria-current={current === id ? 'true' : undefined} onClick={() => goTo(id)}>{title}</button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
        <div className="about-body" ref={body} onScroll={onScroll} tabIndex={0} role="region" aria-label="Topic text">
          {ABOUT.map((topic) => <Topic key={topic.id} topic={topic} goTo={goTo} onClose={onClose} />)}
        </div>
      </div>
    </dialog>
  );
}

function Topic({ topic, goTo, onClose }) {
  const { id, title, code, definition, api, text, points, steps, after = [], outcomes, chain, resources, operations, attributes, diagram, link, see } = topic;
  const config = useConfig().data;
  const signedOut = !config || (config.signIn && !config.user);
  const { canRead } = useAccess();
  const page = Object.hasOwn(RESOURCES, id) && !signedOut && canRead(id) && paths.list(id);
  return (
    <section data-topic={id}>
      <h3 tabIndex={-1}>{Object.hasOwn(RESOURCES, id) && <i className="port" data-type={id} aria-hidden="true" />}{title}</h3>
      {code && <p className="about-meta">TM Forum Open API {code}</p>}
      {api && <p className="about-meta">Resource <code>{definition}</code> in the <TopicLink id={api} goTo={goTo} /></p>}
      {text.map((paragraph) => <Text key={paragraph}>{paragraph}</Text>)}
      {chain && (
        <ol className="about-chain">
          {chain.map((type) => (
            <li key={type}><button type="button" data-type={type} onClick={() => goTo(type)}><i className="port" aria-hidden="true" />{topicOf(type).title}</button></li>
          ))}
        </ol>
      )}
      {points && <Pairs list={points} />}
      {steps && <ol className="about-steps" start={steps.first}>{steps.list.map((step) => <li key={step}><Marked>{step}</Marked></li>)}</ol>}
      {after.map((paragraph) => <Text key={paragraph}>{paragraph}</Text>)}
      {outcomes && <Pairs list={outcomes} />}
      {resources && (
        <>
          <h4>Resources</h4>
          <dl>{resources.map((type) => (
            <div key={type}><dt><TopicLink id={type} goTo={goTo} /></dt><dd>{RESOURCES[type]?.about || topicOf(type).text[0]}</dd></div>
          ))}</dl>
        </>
      )}
      {attributes && (
        <>
          <h4>Main attributes</h4>
          <Pairs list={Object.entries(attributes).map(([name, meaning]) => [label(name), meaning, name])} />
        </>
      )}
      {operations && <p><strong>What the API allows:</strong> {operations.join(', ').toLowerCase()}</p>}
      {diagram && (
        <figure>
          <a href={diagram.src} target="_blank" rel="noreferrer"><img src={diagram.src} alt={diagram.alt} width={diagram.width} height={diagram.height} /></a>
          <figcaption>{diagram.caption} <a href={diagram.src} target="_blank" rel="noreferrer">Open the diagram in a new tab</a></figcaption>
        </figure>
      )}
      {link && <p><a href={link[1]} target="_blank" rel="noreferrer">{link[0]}</a></p>}
      {see && <p><strong>See also:</strong> {see.map((other, i) => <span key={other}>{i > 0 && ', '}<TopicLink id={other} goTo={goTo} /></span>)}</p>}
      {page && <p><a href={page} onClick={onClose}>Open the {RESOURCES[id].many.toLowerCase()} page</a></p>}
    </section>
  );
}

const TopicLink = ({ id, goTo }) => <button type="button" className="link" onClick={() => goTo(id)}>{topicOf(id).title}</button>;

const Pairs = ({ list }) => (
  <dl>{list.map(([term, meaning, name]) => (
    <div key={term}><dt>{term}{name && <code>{name}</code>}</dt><dd><Marked>{meaning}</Marked></dd></div>
  ))}</dl>
);

/** Text in which `backticks` mark code and **asterisks** mark the name of a button. */
const Marked = ({ children }) => children.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) => {
  if (part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
  return part.startsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part;
});

const Text = ({ children }) => <p><Marked>{children}</Marked></p>;
