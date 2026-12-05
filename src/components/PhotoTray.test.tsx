import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PhotoTray, type StagedPhoto } from './PhotoTray';

const staged = (n: number): StagedPhoto[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, file: new File([`img${i}`], `p${i + 1}.jpg`, { type: 'image/jpeg' }) }));

function renderTray(photos: StagedPhoto[], over: Partial<Parameters<typeof PhotoTray>[0]> = {}) {
  const props = {
    photos, max: 6, disabled: false,
    onAdd: vi.fn(), onRemove: vi.fn(), onCancel: vi.fn(), onAnalyse: vi.fn(),
    ...over,
  };
  return { props, ...render(<PhotoTray {...props} />) };
}

describe('PhotoTray', () => {
  let created: string[];

  beforeEach(() => {
    created = [];
    let n = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:thumb-${++n}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  it('should show one thumbnail per photo', () => {
    renderTray(staged(3));
    expect(screen.getAllByRole('img')).toHaveLength(3);
    expect(screen.getByRole('img', { name: 'Photo 2' })).toHaveAttribute('src', created[1]);
  });

  it('should remove the photo whose button is tapped', async () => {
    const user = userEvent.setup();
    const { props } = renderTray(staged(3));
    await user.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    expect(props.onRemove).toHaveBeenCalledWith('p2');
  });

  it('should revoke the thumbnail URL of a removed photo and on unmount', () => {
    const photos = staged(2);
    const { rerender, unmount, props } = renderTray(photos);
    rerender(<PhotoTray {...props} photos={[photos[1]]} />);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(created[0]);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(created[1]);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(created[1]);
  });

  it('should name the count on Analyse', () => {
    const { unmount } = renderTray(staged(1));
    expect(screen.getByRole('button', { name: 'Analyse 1 photo' })).toBeEnabled();
    unmount();
    renderTray(staged(3));
    expect(screen.getByRole('button', { name: 'Analyse 3 photos' })).toBeEnabled();
  });

  it('should add more photos until the maximum, then say so', async () => {
    const user = userEvent.setup();
    const { props, unmount } = renderTray(staged(5));
    await user.click(screen.getByRole('button', { name: 'Add photos' }));
    expect(props.onAdd).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('6 photos max')).not.toBeInTheDocument();
    unmount();

    renderTray(staged(6));
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeDisabled();
    expect(screen.getByText('6 photos max')).toBeInTheDocument();
  });

  it('should cancel and analyse', async () => {
    const user = userEvent.setup();
    const { props } = renderTray(staged(2));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Analyse 2 photos' }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onAnalyse).toHaveBeenCalledTimes(1);
  });

  it('should disable Add and Analyse when disabled, and show an error above the photos', () => {
    renderTray(staged(2), { disabled: true, error: "Couldn't read photo 2. Remove it or pick another." });
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Analyse 2 photos' })).toBeDisabled();
    expect(screen.getByText("Couldn't read photo 2. Remove it or pick another.")).toBeInTheDocument();
  });
});
