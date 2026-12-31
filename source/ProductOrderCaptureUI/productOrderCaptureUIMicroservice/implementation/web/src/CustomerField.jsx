import { useList, useLists } from './api.js';
import { KINDS, customerOf, customersOf, withCustomer } from './customer.js';
import { Labelled } from './fields.jsx';
import { ORDERING_TYPES } from './resources.js';

/** Who an order is for: a customer who has ordered before, or a new one. */
export function CustomerField({ type, value, onChange, errors }) {
  const orders = useList(type);
  const lists = useLists(ORDERING_TYPES);
  const known = customersOf([orders, ...ORDERING_TYPES.map((each) => lists[each])].flatMap(({ data }) => data || []));
  const customer = customerOf(value) || {};
  const set = (change) => {
    const next = { ...customer, ...change };
    onChange(withCustomer(value, next.name || next.id ? next : undefined));
  };
  const chosen = known.find(({ id, name }) => id === customer.id && name === customer.name);
  return (
    <fieldset className="group">
      <legend>Customer</legend>
      <div className="inline">
        {known.length > 0 && (
          <Labelled title="Who the order is for" render={(ids) => (
            <select {...ids} value={chosen?.id || ''} onChange={(e) => onChange(withCustomer(value, known.find(({ id }) => id === e.target.value)))}>
              <option value="">A new customer</option>
              {known.map(({ id, name }) => <option key={id} value={id}>{name} ({id})</option>)}
            </select>
          )} />
        )}
        <Labelled title="Customer name" required error={errors['customer.name']} render={(ids) => <input type="text" {...ids} value={customer.name ?? ''} onChange={(e) => set({ name: e.target.value })} />} />
        <Labelled title="Customer number" required error={errors['customer.id']} render={(ids) => <input type="text" {...ids} value={customer.id ?? ''} onChange={(e) => set({ id: e.target.value })} />} />
        <Labelled title="The customer is" render={(ids) => (
          <select {...ids} value={customer['@referredType'] || 'Individual'} onChange={(e) => onChange(withCustomer(value, { ...customer, '@referredType': e.target.value }))}>
            {Object.entries(KINDS).map(([kind, text]) => <option key={kind} value={kind}>{text}</option>)}
          </select>
        )} />
      </div>
    </fieldset>
  );
}
