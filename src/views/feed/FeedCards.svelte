<script lang="ts">
  // The cards of a feed list: the line that says the list is empty or could not be read, then each post,
  // recommendation and review.
  import { session } from '../../app';
  import { text } from '../../strings/loc';
  import { feed } from './feed.svelte';
  import type { FeedList } from './feed-list.svelte';
  import PostCard from './PostCard.svelte';
  import ReviewCard from './ReviewCard.svelte';

  let { list }: { list: FeedList } = $props();

  const me = $derived(session.user?.userId ?? null);
</script>

{#if list.quiet}<p class="quiet">{text(list.quiet)}</p>{/if}
{#each list.entries as entry (entry.key)}
  {@const item = entry.item}
  {#if item.kind !== 'review'}
    <PostCard
      post={item.post}
      canVote={item.post.ownerId !== me}
      onVote={(value) => void list.vote(entry.key, value)}
      onPerson={list.everyone ? (id) => feed.openPerson(id) : null}
      onOpen={() => feed.openThread(item.post.ownerId, item.post.postId, item.post)}
      onMenu={list.postMenus && me ? (x, y) => feed.postMenu(entry, x, y) : null}
      onMention={me ? (username) => void feed.openMention(username) : null}
    />
  {:else}
    <ReviewCard
      review={item.review}
      canVote={item.review.userId !== me}
      onVote={(value) => void list.vote(entry.key, value)}
      onRead={() => feed.openReader(list, entry)}
      showAuthor={list.everyone}
      onPerson={list.everyone ? (id) => feed.openPerson(id) : null}
    />
  {/if}
{/each}
