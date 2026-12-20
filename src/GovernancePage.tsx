import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { AccountInfo } from "./chainTypes";
import { canVote, heartwoodOf } from "./heartwoodNetwork";
import { CurrentVote, WalletSelect, type WalletPageProps } from "./WalletPages";
import type { WalletReference } from "./storage";
import { ValidatorTable, type Seating } from "./ValidatorTable";

export function ValidatorVotingHint({ data, info }: { data: WalletPageProps["data"]; info: AccountInfo }) {
  if (!info.validatorName || canVote(info)) return null;
  if (data.validators.some(item => item.address === info.address && item.status === "resigned-permanent")) return null;
  return <p className="flow-note">Validators vote from a separate wallet.</p>;
}

/** A rank at the cutoff does not prove that the validator holds a seat this round. */
function useSeating({ net, data }: WalletPageProps) {
  const reader = heartwoodOf(net)?.reader;
  const { directoryBlock, validators } = data;
  const [result, setResult] = useState<{
    reader: typeof reader; validators: typeof validators; block: string; seating: Seating | null;
  }>();
  useEffect(() => {
    if (!reader || !directoryBlock) return;
    let current = true;
    const finish = (seating: Seating | null) => {
      if (current) setResult({ reader, validators, block: directoryBlock, seating });
    };
    reader.roundValidators(directoryBlock).then(roster => {
      if (!current) return;
      const directory = new Map(validators.map(v => [v.address, v.name]));
      if (directory.size !== validators.length) return finish(null);
      for (const [address, name] of roster) {
        if (directory.get(address) !== name) return finish(null);
      }
      const seated = new Set(roster.keys());
      const standby = new Set(validators.filter(v => v.status === "active" && !seated.has(v.address)).map(v => v.address));
      finish({ seated, standby });
    }, () => finish(null));
    return () => { current = false; };
  }, [reader, directoryBlock, validators]);
  if (!reader || !directoryBlock) return null;
  // Every block brings a new directory. Keep the seats last read until the roster of the new one is in, so the counts
  // and the chosen Seated or Standby filter do not drop out every block.
  if (result?.reader === reader) return result.seating;
  return undefined;
}

/** Read-only network directory. Registered and seated are different on this network. */
export function WalletGovernance(props: WalletPageProps & { selected: WalletReference | null; onVote?: () => void; directoryOnly?: boolean }) {
  const { net, data, selected, onVote } = props;
  const view = data.wallets.find(wallet => wallet.ref.id === selected?.id);
  const registered = data.validators.filter(validator => validator.status === "active").length;
  const seating = useSeating(props);
  return <div className="vt-page">
    <dl className="validator-metrics">
      <div><dt>All validators</dt><dd>{data.validators.length}</dd></div>
      <div><dt>Registered</dt><dd>{registered}</dd></div>
      <div><dt>Seated</dt><dd>{seating?.seated.size ?? "—"}</dd></div>
      <div><dt>Standby</dt><dd>{seating?.standby.size ?? "—"}</dd></div>
    </dl>
    {seating === null && <p className="flow-note" role="status">Seat data unavailable.</p>}
    {selected?.kind === "phrase" && view && onVote && <ValidatorVotingHint data={data} info={view.info} />}
    <ValidatorTable key={props.selectedWalletId} net={net} directory={data.validators} seating={seating} current={view?.info.vote}
      hideBalances={props.hideBalances}
      actions={selected?.kind === "phrase" && view && canVote(view.info) && onVote &&
        <button type="button" className="button button-primary" onClick={onVote}>Go to voting <ArrowRight size={16} /></button>} />
    {!props.directoryOnly && <section className="panel vt-current">
      <div className="panel-head"><h2>This wallet's vote</h2>
        {view && <span className="wt-badge">{view.info.vote.length} {view.info.vote.length === 1 ? "validator" : "validators"}</span>}<WalletSelect {...props} /></div>
      <div className="panel-body">
        {selected ? <CurrentVote view={view} validators={data.validators} /> : <p>No wallet yet, so there is no vote to show. Create or import a wallet to vote.</p>}
      </div>
    </section>}
  </div>;
}
