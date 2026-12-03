import { Component, Type, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { FormField, form } from '@angular/forms/signals';

import { DiffEditorComponent } from '../../../editor/src/lib/diff-editor.component';
import { EditorComponent } from '../../../editor/src/lib/editor.component';
import { NGX_MONACO_EDITOR_CONFIG } from '../../../editor/src/lib/config';

/** Counters and spies for the faked monaco global. */
let disposed: { editor: number; models: number; listeners: number };
let updateOptions: ReturnType<typeof vi.fn>;
let create: ReturnType<typeof vi.fn>;
let createDiffEditor: ReturnType<typeof vi.fn>;
let layoutCalls: number[];
/** The fake editor's text and change listeners (called synchronously, like monaco). */
let content: string;
let contentListeners: Array<() => void>;
let setValue: ReturnType<typeof vi.fn<(text: string) => void>>;
/** Change the text and notify listeners: a keystroke, or what setValue() does. */
function applyText(text: string) {
  content = text;
  contentListeners.forEach(fn => fn());
}

function installMonacoMock() {
  disposed = { editor: 0, models: 0, listeners: 0 };
  updateOptions = vi.fn();
  layoutCalls = [];
  content = '';
  contentListeners = [];
  setValue = vi.fn(applyText);

  const listener = { dispose: () => { disposed.listeners++; } };
  const fakeEditor = {
    setValue,
    getValue: () => content,
    layout: () => { layoutCalls.push(1); },
    updateOptions,
    onDidChangeModelContent: (fn: () => void) => {
      contentListeners.push(fn);
      return listener;
    },
    onDidBlurEditorWidget: () => listener,
    dispose: () => { disposed.editor++; }
  };
  const fakeModel = { setValue: () => {}, dispose: () => { disposed.models++; } };

  create = vi.fn(() => fakeEditor);
  createDiffEditor = vi.fn(() => ({ ...fakeEditor, setModel: () => {} }));

  (window as any).monaco = {
    editor: {
      create,
      createDiffEditor,
      createModel: () => fakeModel,
      getModel: () => null,
      setTheme: vi.fn()
    },
    Uri: { parse: (value: string) => ({ value }) }
  };
}

@Component({
  standalone: true,
  imports: [EditorComponent],
  template: `<ngx-monaco-editor [options]="options" [model]="model"></ngx-monaco-editor>`
})
class HostComponent {
  options: any = {};
  model: any = undefined;
}

@Component({
  standalone: true,
  imports: [EditorComponent, ReactiveFormsModule],
  template: `<ngx-monaco-editor [formControl]="control"></ngx-monaco-editor>`
})
class FormHostComponent {
  control = new FormControl('text');
}

@Component({
  standalone: true,
  imports: [EditorComponent, FormField],
  template: `<ngx-monaco-editor [formField]="field"></ngx-monaco-editor>`
})
class SignalFormHostComponent {
  field = form(signal('text'));
}

@Component({
  standalone: true,
  imports: [DiffEditorComponent],
  template: `<ngx-monaco-diff-editor [originalModel]="model" [modifiedModel]="model"></ngx-monaco-diff-editor>`
})
class DiffHostComponent {
  model = { code: 'x', language: 'json' };
}

describe('EditorComponent lifecycle', () => {
  let fixture: ComponentFixture<HostComponent>;

  beforeEach(async () => {
    installMonacoMock();
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [{ provide: NGX_MONACO_EDITOR_CONFIG, useValue: {} }]
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    // Allow the (possibly async) monaco loader path to resolve.
    await new Promise(resolve => setTimeout(resolve));
  });

  function editor(): EditorComponent {
    return fixture.debugElement.children[0].componentInstance as EditorComponent;
  }

  it('creates the editor once monaco is available', () => {
    expect(editor()['_editor']).toBeTruthy();
  });

  it('disposes the editor and its listeners on destroy', () => {
    fixture.destroy();
    expect(disposed.editor).toBe(1);
    expect(disposed.listeners).toBeGreaterThanOrEqual(2);
  });

  it('disposes models it created on destroy (no leak)', async () => {
    // Fresh fixture with the model present at first init, so a model is created.
    const withModel = TestBed.createComponent(HostComponent);
    withModel.componentInstance.model = { value: 'x', language: 'json' };
    withModel.detectChanges();
    await new Promise(resolve => setTimeout(resolve));

    withModel.destroy();
    expect(disposed.models).toBeGreaterThanOrEqual(1);
  });

  it('does not create an editor when destroyed before monaco has loaded', async () => {
    create.mockClear();
    const shortLived = TestBed.createComponent(HostComponent);
    shortLived.detectChanges();
    // Destroyed while still waiting on the shared monaco load promise.
    shortLived.destroy();
    await new Promise(resolve => setTimeout(resolve));

    expect(create).not.toHaveBeenCalled();
  });

  it('does not create a diff editor when destroyed before monaco has loaded', async () => {
    const shortLived = TestBed.createComponent(DiffHostComponent);
    shortLived.detectChanges();
    shortLived.destroy();
    await new Promise(resolve => setTimeout(resolve));

    expect(createDiffEditor).not.toHaveBeenCalled();
  });

  it('stops listening to window resize after destroy', () => {
    fixture.destroy();
    layoutCalls.length = 0;
    window.dispatchEvent(new Event('resize'));

    expect(layoutCalls).toHaveLength(0);
  });

  it('setDisabledState updates a live editor immediately', () => {
    editor().setDisabledState(true);
    expect(updateOptions).toHaveBeenCalledWith({ readOnly: true });
  });
});

describe('EditorComponent value sync', () => {
  let fixture: ComponentFixture<HostComponent>;
  let onChange: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    installMonacoMock();
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [{ provide: NGX_MONACO_EDITOR_CONFIG, useValue: {} }]
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    onChange = vi.fn();
    editor().registerOnChange(onChange);
  });

  function editor(): EditorComponent {
    return fixture.debugElement.children[0].componentInstance as EditorComponent;
  }

  async function write(value: string) {
    editor().writeValue(value);
    await new Promise(resolve => setTimeout(resolve));
  }

  it('shows a written value without reporting it back as a change', async () => {
    await write('{"a":1}');

    expect(setValue).toHaveBeenLastCalledWith('{"a":1}');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reports what the user types', () => {
    applyText('typed');

    expect(onChange).toHaveBeenCalledWith('typed');
  });

  it('reports a setValue() made through the editor instance', () => {
    // e.g. a consumer using the editor from (onInit)
    setValue('from consumer');

    expect(onChange).toHaveBeenCalledWith('from consumer');
  });

  it('reports user edits made after a written value', async () => {
    await write('written');
    applyText('written!');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('written!');
  });

  it('does not replace the text when the editor already shows the written value', async () => {
    applyText('same');
    setValue.mockClear();

    await write('same');

    expect(setValue).not.toHaveBeenCalled();
  });
});

describe('EditorComponent in a form', () => {
  /** Render a host with a bound editor and wait until the editor exists. */
  async function render<T>(host: Type<T>): Promise<T> {
    installMonacoMock();
    await TestBed.configureTestingModule({
      imports: [host],
      providers: [{ provide: NGX_MONACO_EDITOR_CONFIG, useValue: {} }]
    }).compileComponents();
    const fixture = TestBed.createComponent(host);
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    return fixture.componentInstance;
  }

  it('FormControl: is pristine with a null value after reset()', async () => {
    const { control } = await render(FormHostComponent);

    applyText('edited');
    expect(control.value).toBe('edited');
    expect(control.dirty).toBe(true);

    control.reset();
    await new Promise(resolve => setTimeout(resolve));

    expect(content).toBe('');
    expect(control.value).toBeNull();
    expect(control.pristine).toBe(true);
  });

  it('signal form: is not dirty after reset()', async () => {
    const { field } = await render(SignalFormHostComponent);

    applyText('edited');
    expect(field().value()).toBe('edited');
    expect(field().dirty()).toBe(true);

    field().reset('');
    await new Promise(resolve => setTimeout(resolve));

    expect(content).toBe('');
    expect(field().value()).toBe('');
    expect(field().dirty()).toBe(false);
  });
});
