<script lang="ts">
  // A person's page: the top (PersonTop) with the friend keys under it on someone else's page, then the tabs: All
  // posts (with the post box on the reader's own page), Reviews, Favourites, Replies and Recommendations (with
  // "Recommend something" on the reader's own page). A blocked person's page shows the blocked line alone.
  import { onMount } from 'svelte';

  import type { Person } from '../../api/community';
  import { community, presence, session } from '../../app';
  import { icons } from '../../design/icons';
  import { text } from '../../strings/loc';
  import TabStrip from '../edit/TabStrip.svelte';
  import { openMenu, type MenuEntry } from '../menu/menu.svelte';
  import Composer from './Composer.svelte';
  import FavoritesTab from './FavoritesTab.svelte';
  import { feed } from './feed.svelte';
  import FeedCards from './FeedCards.svelte';
  import FeedColumn from './FeedColumn.svelte';
  import PersonTop from './PersonTop.svelte';
  import { PROFILE_TABS, type PersonView, type ProfileTab } from './person-view.svelte';
  import ReplyCards from './ReplyCards.svelte';

  let { person, active }: { person: PersonView; active: boolean } = $props();

  const me = $derived(session.user?.userId ?? null);
  let busy = $state(false);

  // The reader's own switch for the online dot: their own page shows it at once, as they are here.
  let shares = $state(presence.shares);
  onMount(() => presence.onChange(() => (shares = presence.shares)));

  // The dot: what the server says on someone else's page; on the reader's own, green while their switch is on and
  // none while it is off. Before the switch is read, the server's answer says whether it is on.
  function dotOf(profile: Person): boolean | null {
    if (profile.userId !== me) return profile.online;
    if (shares === null) return profile.online === null ? null : true;
    return shares ? true : null;
  }

  const onMention = $derived(me ? (username: string) => void feed.openMention(username) : null);

  async function change(send: () => Promise<void>) {
    busy = true;
    await feed.change(person, send);
    busy = false;
  }

  function friendsMenu(event: MouseEvent, profile: Person) {
    const key = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu([{ label: text('Rpm_Profile_RemoveFriend'), glyph: icons.userMinus, run: () => void change(() => community.removeFriend(profile.userId)) }], key.left, key.bottom + 4);
  }

  // Recommend something, on the reader's own Recommendations tab: what plays now, and how to recommend anything else.
  function somethingMenu(event: MouseEvent) {
    const key = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const playing = feed.playingNow();
    const entries: MenuEntry[] = [
      {
        label: text('Rpm_Profile_RecommendPlaying'),
        glyph: icons.bullhorn,
        disabled: !playing,
        run: () => playing && feed.recommend(playing),
      },
      { label: text('Rpm_Profile_RecommendHowDesktop'), glyph: icons.info, disabled: true, run: () => {} },
    ];
    openMenu(entries, key.left, key.bottom + 4);
  }
</script>

{#snippet keys(profile: Person)}
  {#if profile.blocked}
    <div class="blocked">
      <p>{text('Rpm_Profile_Blocked')}</p>
      <button class="glass-button" disabled={busy} onclick={() => change(() => community.unblock(profile.userId))}>{text('Rpm_Profile_Unblock')}</button>
    </div>
  {:else}
    <div class="keys">
      {#if profile.friendship === 'requested'}
        <button class="glass-button" disabled={busy} onclick={() => change(() => community.removeFriend(profile.userId))}>{text('Rpm_Profile_Requested')}</button>
      {:else if profile.friendship === 'incoming'}
        <button class="glass-button primary" disabled={busy} onclick={() => change(() => community.acceptFriend(profile.userId))}>{text('Rpm_Profile_Accept')}</button>
        <button class="glass-button" disabled={busy} onclick={() => change(() => community.removeFriend(profile.userId))}>{text('Rpm_Profile_Decline')}</button>
      {:else if profile.friendship === 'friends'}
        <button class="glass-button" disabled={busy} onclick={(event) => friendsMenu(event, profile)}>{text('Rpm_Profile_Friends')}</button>
      {:else}
        <button class="glass-button primary" disabled={busy} onclick={() => change(() => community.requestFriend(profile.userId))}>{text('Rpm_Profile_AddFriend')}</button>
      {/if}
    </div>
  {/if}
{/snippet}

<FeedColumn pager={person.profile?.blocked ? null : person.pager} {active}>
  {#if person.profile}
    {@const profile = person.profile}
    {#if me && profile.userId !== me}
      <PersonTop person={profile} online={dotOf(profile)} {onMention}>
        {#snippet below()}{@render keys(profile)}{/snippet}
      </PersonTop>
    {:else}
      <PersonTop person={profile} online={dotOf(profile)} {onMention} />
    {/if}
  {/if}
  {#if person.loaded && !person.profile?.blocked}
    <TabStrip tabs={PROFILE_TABS} bind:current={() => person.tab, (tab) => void person.pick(tab as ProfileTab)} compact fills />
    {#if person.tab === 'all'}
      {#if person.own}<Composer prompt={text('Rpm_Profile_PostPrompt')} offerSong onSend={(body, song) => feed.post(body, song)} />{/if}
      <FeedCards list={person.all} />
    {:else if person.tab === 'reviews'}
      <FeedCards list={person.reviews} />
    {:else if person.tab === 'favorites'}
      <FavoritesTab tab={person.favorites} name={person.profile?.displayName ?? ''} />
    {:else if person.tab === 'replies'}
      <ReplyCards list={person.replies} />
    {:else}
      {#if person.own}
        <button class="glass-button something" onclick={somethingMenu}><i class="icon">{icons.bullhorn}</i>{text('Rpm_Profile_RecommendSomething')}</button>
      {/if}
      <FeedCards list={person.recommendations} />
    {/if}
  {/if}
</FeedColumn>

<style>
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    justify-content: center;
  }

  .blocked {
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: center;
  }

  .something {
    align-self: flex-start;
  }

  .blocked p {
    margin: 0;
    color: rgb(255 255 255 / 0.533);
    font-size: var(--feed-body);
  }
</style>
