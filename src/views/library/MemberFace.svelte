<script lang="ts">
  // One member of a band: a round photograph over their name. Until it comes, and where there is none, the
  // circle carries their initials.
  import { artistArt } from '../../app';
  import type { BandMember } from '../../library/dossier';
  import { picture } from '../picture';
  import { readWhole } from '../whole';

  let { member }: { member: BandMember } = $props();

  let photo = $state<string | null>(null);

  // A photograph from a partial answer is shown, and the whole one takes its place when it arrives.
  $effect(() => {
    const name = member.name;
    photo = null;
    return readWhole(
      () => artistArt.photo(name),
      (again) => artistArt.whenWhole(name, again),
      (url) => (photo = url),
    );
  });

  const initials = $derived(
    member.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join(''),
  );
</script>

<div class="member">
  <span class="face" class:gone={member.hasDied}>
    {#if photo}<img use:picture={photo} alt="" />{:else}{initials}{/if}
  </span>
  <small>{member.name}</small>
</div>

<style>
  .member {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: center;
    width: 88px;
  }

  .face {
    position: relative;
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    overflow: hidden;
    border-radius: 50%;
    background: rgb(255 255 255 / 0.18);
    font-size: 18px;
  }

  .face img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  small {
    width: 100%;
    font-size: 11px;
    line-height: 14px;
    text-align: center;
    overflow-wrap: anywhere;
  }
</style>
