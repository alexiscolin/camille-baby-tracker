import type { LabelLine } from '../utils/label-lines';
import styles from './ProductFacts.module.css';

interface ProductFactsProps {
  /** Where it sits in its card: the card places it. */
  className?: string;
  facts: LabelLine[];
  /** One per line, for what it describes (aria-describedby) to name them. */
  ids: string[];
}

/**
 * What a new product's pack gives, for the parent to check against the pack before it is added
 * (see labelLines): on the question offering its Add, then on the row the Add became.
 */
export function ProductFacts({ className, facts, ids }: ProductFactsProps) {
  return (
    <div className={className ? `${styles.facts} ${className}` : styles.facts}>
      {facts.map((fact, i) => (
        <p key={fact.text} id={ids[i]} className={fact.warning ? styles.warning : undefined}>{fact.text}</p>
      ))}
    </div>
  );
}
