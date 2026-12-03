<script lang="ts">
  // The top of a person's page, as on the phones: the banner, the photo over its foot (a gold ring for a supporter),
  // the online dot and the name with the supporter's heart or the developer's mark, the @username, the developer pill,
  // the badge, the description, the size of the collection, when they joined, and what they are playing. What stands
  // under it (the friend keys, or the blocked line) comes from the page.
  import type { Snippet } from 'svelte';

  import type { Person } from '../../api/community';
  import { artistArt, faces } from '../../app';
  import { icons } from '../../design/icons';
  import { badgeOf } from '../../social/badges';
  import { grouped, monthAndYear } from '../../social/written';
  import { text } from '../../strings/loc';
  import { picture } from '../picture';
  import { alreadyWhole, readWhole } from '../whole';
  import BadgePill from './BadgePill.svelte';
  import Face from './Face.svelte';
  import { songLine } from './parts';
  import PostText from './PostText.svelte';

  let {
    person,
    online,
    onMention,
    below,
  }: {
    person: Person;
    // The dot left of the name: green while they use rpm, grey when not; null draws none.
    online: boolean | null;
    // Opens the page of the person an @mention in the description names; null leaves the mentions still.
    onMention: ((username: string) => void) | null;
    below?: Snippet;
  } = $props();

  let banner = $state<string | null>(null);

  // The uploaded banner, or the photo of the artist the person is playing when they chose that. Nothing playing
  // leaves the plate plain, as on the phones.
  // The artist's photo from a partial answer is shown, and the whole one takes its place when it arrives.
  $effect(() => {
    const shown = person;
    banner = null;
    const act = shown.bannerFollowsListening ? (shown.listening?.artist ?? null) : null;
    if (act) return readWhole(() => artistArt.photo(act), (again) => artistArt.whenWhole(act, again), (url) => (banner = url));
    if (shown.bannerFollowsListening || !shown.hasBanner) return;
    return readWhole(() => faces.banner(shown.userId, shown.bannerUpdatedAt), alreadyWhole, (url) => (banner = url));
  });

  const badge = $derived(badgeOf(person.badge));

  // "1,610 albums, 23,329 tracks". Nothing when the person's app has not sent its counts.
  const counts = $derived.by(() => {
    const held = person.counts;
    if (!held || held.albums <= 0) return null;
    const albums = held.albums === 1 ? text('Stats_AlbumsOne') : text('Stats_Albums', grouped(held.albums));
    const tracks = held.tracks === 1 ? text('Rpm_Profile_TracksOne') : text('Rpm_Queue_Count', grouped(held.tracks));
    return text('Rpm_Library_CountsJoin', albums, tracks);
  });
</script>

<div class="top">
  <div class="plates">
    <div class="banner">{#if banner}<img use:picture={banner} alt="" />{/if}</div>
    <span class="photo">
      <Face userId={person.userId} hasAvatar={person.hasAvatar} stamp={person.avatarUpdatedAt} name={person.displayName} size={120} ring={person.supporter ? 'gold' : 'plain'} />
    </span>
  </div>

  <p class="name" class:gold={person.supporter && !person.developer} class:developer={person.developer}>
    {#if online !== null}
      {@const label = text(online ? 'Rpm_Profile_PresenceOnline' : 'Rpm_Profile_PresenceOffline')}
      <span class="dot" class:online role="img" aria-label={label} title={label}></span>
    {/if}
    <span>{person.displayName}</span>
    {#if person.supporter}<i class="icon heart">{icons.heart}</i>{/if}
    {#if person.developer}<i class="icon mark" role="img" aria-label={text('Profile_Developer')}>{icons.code}</i>{/if}
  </p>
  {#if person.username}<p class="username">@{person.username}</p>{/if}
  {#if person.developer}<p class="developer-pill"><i class="icon">{icons.code}</i>{text('Profile_Developer')}</p>{/if}
  {#if badge}<div class="badge"><BadgePill name={text(badge.name)} colour={person.badgeColour} /></div>{/if}
  {#if person.bio.trim()}<PostText body={person.bio} {onMention} large />{/if}
  {#if counts}<p class="counts">{counts}</p>{/if}
  {#if person.createdAt > 0}<p class="since">{text('Rpm_Profile_MemberSince', monthAndYear(person.createdAt))}</p>{/if}
  {#if person.listening}
    <p class="playing"><i class="icon">{icons.play}</i><span>{songLine(person.listening)}</span></p>
  {/if}
  {#if below}<div class="below">{@render below()}</div>{/if}
</div>

<style>
  .top {
    display: flex;
    flex-direction: column;
    align-items: center;
    margin-bottom: 4px;
    text-align: center;
  }

  /* The photo's centre stands 14 above the banner's foot: 150 of banner, then half the photo less 14. */
  .plates {
    position: relative;
    align-self: stretch;
    height: calc(150px + 60px - 14px);
  }

  .banner {
    position: relative;
    height: 150px;
    overflow: hidden;
    border-radius: 12px;
    background: rgb(255 255 255 / 0.078);
  }

  .banner img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .photo {
    position: absolute;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
  }

  p {
    margin: 0;
  }

  .name {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: center;
    max-width: 100%;
    margin-top: 8px;
    color: #fff;
    font-size: var(--feed-title);
    font-weight: 600;
  }

  .name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name.gold {
    color: var(--feed-gold);
  }

  .name .heart {
    color: var(--feed-gold);
    font-size: 16px;
  }

  .name.developer,
  .name .mark {
    color: var(--feed-developer);
  }

  .name .mark {
    font-size: 15px;
  }

  .dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: rgb(255 255 255 / 0.35);
  }

  .dot.online {
    background: #34c759;
  }

  .username {
    color: rgb(255 255 255 / 0.667);
    font-size: var(--feed-body);
    user-select: text;
  }

  /* The developers' colour on a faint wash of it, as the phones draw it. */
  .developer-pill {
    display: inline-flex;
    gap: 7px;
    align-items: center;
    margin-top: 6px;
    padding: 5px 12px;
    border: 1px solid rgb(108 240 194 / 0.6);
    border-radius: 14px;
    background: rgb(108 240 194 / 0.14);
    color: var(--feed-developer);
    font-size: var(--feed-body);
    font-weight: 600;
  }

  .developer-pill .icon {
    font-size: 11px;
  }

  .badge {
    margin-top: 6px;
  }

  .counts,
  .since {
    color: rgb(255 255 255 / 0.533);
    font-size: var(--feed-meta);
  }

  .counts {
    margin-top: 6px;
    font-weight: 600;
  }

  .playing {
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: center;
    max-width: 100%;
    margin: 16px 0 4px;
    color: rgb(255 255 255 / 0.933);
    font-size: var(--feed-body);
  }

  .playing .icon {
    color: #fff;
    font-size: 11px;
  }

  .playing span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .below {
    margin-top: 12px;
  }
</style>
